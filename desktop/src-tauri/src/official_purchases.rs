//! Explicit, read-only Alibaba Cloud account and Model Studio order queries. Authentication
//! stays inside the configured Alibaba Cloud CLI. Never forward its raw output.
use crate::local_usage::sources;
use serde_json::Value;
use std::{path::Path, process::Stdio, time::Duration};
use tokio::{io::AsyncReadExt, process::Command};

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Purchase {
    provider: &'static str,
    date: String,
    order_id: String,
    product: String,
    currency: String,
    amount: String,
}

const PAGE: usize = 100;
const MAX_BYTES: u64 = 2 * 1024 * 1024;
const FAILED: &str = "failed";

fn valid_request(cycle: &str, product: &str) -> bool {
    cycle.len() == 7
        && matches!(product, "sfm" | "dashscope" | "bailian")
        && cycle.split_once('-').is_some_and(|(year, month)| {
            year.len() == 4
                && year.bytes().all(|b| b.is_ascii_digit())
                && month.bytes().all(|b| b.is_ascii_digit())
                && matches!(month.parse::<u8>(), Ok(1..=12))
        })
}

async fn page(
    cli: &Path,
    cycle: &str,
    product: &str,
    number: usize,
) -> Result<Value, &'static str> {
    query(
        cli,
        "QueryBill",
        &[
            "--BillingCycle",
            cycle,
            "--ProductCode",
            product,
            "--Type",
            "SubscriptionOrder",
            "--SubscriptionType",
            "Subscription",
            "--PageSize",
            &PAGE.to_string(),
            "--PageNum",
            &number.to_string(),
        ],
    )
    .await
}

async fn query(cli: &Path, action: &str, args: &[&str]) -> Result<Value, &'static str> {
    let mut command = Command::new(cli);
    #[cfg(windows)]
    command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    let mut child = command
        .args([
            "bssopenapi",
            action,
            "--region",
            "cn-hangzhou",
            "--endpoint",
            "business.aliyuncs.com",
        ])
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| FAILED)?;
    let mut bytes = Vec::new();
    child
        .stdout
        .take()
        .ok_or(FAILED)?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|_| FAILED)?;
    if bytes.len() as u64 > MAX_BYTES || !child.wait().await.map_err(|_| FAILED)?.success() {
        return Err(FAILED);
    }
    serde_json::from_slice(&bytes).map_err(|_| FAILED)
}

// Add cash and prepaid cards as fixed-point sums, excluding promotional
// discounts, coupons and credit adjustments. Never substitute the list price.
fn micros(value: &Value) -> Option<u64> {
    if value.is_null() {
        return Some(0);
    }
    let text = match value {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => return None,
    };
    // serde_json may render the smallest supported fraction in exponent form.
    if let Some(tiny) = text.strip_suffix("e-6") {
        return tiny.parse::<u64>().ok().filter(|n| (1..=9).contains(n));
    }
    let (whole, fraction) = text.split_once('.').unwrap_or((&text, ""));
    let fraction = fraction.trim_end_matches('0');
    if whole.len() > 12
        || fraction.len() > 6
        || !text.bytes().all(|b| b.is_ascii_digit() || b == b'.')
    {
        return None;
    }
    Some(whole.parse::<u64>().ok()? * 1_000_000 + format!("{fraction:0<6}").parse::<u64>().ok()?)
}

fn purchase(item: &Value, product: &str) -> Result<Option<Purchase>, &'static str> {
    if item["ProductCode"] != product
        || item["Item"] != "SubscriptionOrder"
        || item["SubscriptionType"] != "Subscription"
        || item["Status"] != "PayFinish"
    {
        return Ok(None);
    }
    let paid = micros(&item["CashAmount"]).ok_or(FAILED)?
        + micros(&item["DeductedByPrepaidCard"]).ok_or(FAILED)?;
    if paid == 0 {
        return Ok(None);
    }
    let date = item["PaymentTime"]
        .as_str()
        .and_then(|t| t.get(..10))
        .ok_or(FAILED)?;
    crate::usage_parser::timestamp(&Value::String(format!("{date}T00:00:00Z"))).ok_or(FAILED)?;
    let currency = item["Currency"].as_str().ok_or(FAILED)?;
    if !matches!(currency, "CNY" | "USD" | "JPY") {
        return Err(FAILED);
    }
    let record = item["RecordID"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or(FAILED)?;
    let sub = item["SubOrderId"].as_str().unwrap_or("");
    let order_id = if !sub.is_empty() && sub != record && sub != "0" {
        format!("{record}/{sub}")
    } else {
        record.to_owned()
    };
    if order_id.len() > 120 || order_id.chars().any(char::is_control) {
        return Err(FAILED);
    }
    let amount = format!("{}.{:06}", paid / 1_000_000, paid % 1_000_000);
    let description = ["ProductDetail", "ProductName"]
        .into_iter()
        .filter_map(|field| item[field].as_str())
        .find(|s| !s.is_empty())
        .unwrap_or(product);
    Ok(Some(Purchase {
        provider: "阿里云百炼",
        date: date.to_owned(),
        order_id,
        product: description.chars().take(128).collect(),
        currency: currency.to_owned(),
        amount: amount
            .trim_end_matches('0')
            .trim_end_matches('.')
            .to_owned(),
    }))
}

fn parse_page(
    root: &Value,
    cycle: &str,
    product: &str,
    number: usize,
    purchases: &mut Vec<Purchase>,
) -> Result<usize, &'static str> {
    let data = &root["Data"];
    if root["Success"] != true || data["BillingCycle"] != cycle || data["PageNum"] != number {
        return Err(FAILED);
    }
    let total = data["TotalCount"]
        .as_u64()
        .filter(|&n| n <= 5000)
        .ok_or(FAILED)? as usize;
    let rows = &data["Items"]["Item"];
    if total == 0 && rows.is_null() {
        return Ok(0);
    }
    let items = rows.as_array().ok_or(FAILED)?;
    if items.len() != total.saturating_sub((number - 1) * PAGE).min(PAGE) {
        return Err(FAILED);
    }
    for item in items {
        if let Some(order) = purchase(item, product)? {
            purchases.push(order);
        }
    }
    Ok(total)
}

fn cli_path() -> Result<std::path::PathBuf, &'static str> {
    let bin = format!("aliyun{}", std::env::consts::EXE_SUFFIX);
    crate::island_quota::command_paths()
        .into_iter()
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join(&bin))
        .find(|path| path.is_file())
        .ok_or("missing_cli")
}

async fn collect(cycle: &str, product: &str) -> Result<Vec<Purchase>, &'static str> {
    let cli = cli_path()?;
    let mut orders = Vec::new();
    let first = page(&cli, cycle, product, 1).await?;
    let total = parse_page(&first, cycle, product, 1, &mut orders)?;
    for number in 2..=total.div_ceil(PAGE) {
        let response = page(&cli, cycle, product, number).await?;
        if parse_page(&response, cycle, product, number, &mut orders)? != total {
            return Err(FAILED);
        }
    }
    Ok(orders)
}

#[tauri::command]
pub async fn fetch_aliyun_purchases(
    cycle: String,
    product: String,
) -> Result<Vec<Purchase>, String> {
    if !valid_request(&cycle, &product) {
        return Err("invalid".into());
    }
    authorized(collect(&cycle, &product)).await
}

#[derive(serde::Serialize)]
pub struct AccountBalance {
    currency: String,
    total: String,
}

fn parse_balance(response: &Value) -> Result<AccountBalance, &'static str> {
    // AvailableAmount is shared across the cloud account and can include credit.
    let currency = response["Data"]["Currency"].as_str().ok_or(FAILED)?;
    let total = response["Data"]["AvailableAmount"].as_str().ok_or(FAILED)?;
    let unsigned = total.strip_prefix('-').unwrap_or(total);
    let (whole, fraction) = unsigned.split_once('.').unwrap_or((unsigned, "0"));
    if response["Success"] != true
        || response["Code"] != "200"
        || !matches!(currency, "CNY" | "USD" | "JPY")
        || total.len() > 48
        || [whole, fraction]
            .iter()
            .any(|s| s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()))
    {
        return Err(FAILED);
    }
    Ok(AccountBalance {
        currency: currency.to_owned(),
        total: total.to_owned(),
    })
}

#[tauri::command]
pub async fn query_aliyun_balance() -> Result<AccountBalance, String> {
    authorized(async {
        let response = query(&cli_path()?, "QueryAccountBalance", &[]).await?;
        parse_balance(&response)
    })
    .await
}

async fn authorized<T>(
    request: impl std::future::Future<Output = Result<T, &'static str>>,
) -> Result<T, String> {
    let mut changes = sources::subscribe();
    if !sources::quota_allowed() {
        return Err("permission_denied".into());
    }
    tokio::select! {
        biased;
        _ = changes.changed() => Err("permission_denied".into()),
        result = tokio::time::timeout(Duration::from_secs(40), request) => {
            if !sources::quota_allowed() || changes.has_changed().unwrap_or(true) {
                return Err("permission_denied".into());
            }
            result.unwrap_or(Err("timeout")).map_err(String::from)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn account_balance_exposes_only_available_amount_and_currency() {
        let mut body = json!({"Code":"200","Success":true,"RequestId":"private",
            "Data":{"AvailableAmount":"-2.50","AvailableCashAmount":"3.00","Currency":"CNY"}});
        assert_eq!(
            json!(parse_balance(&body).unwrap()),
            json!({"currency":"CNY","total":"-2.50"})
        );
        body["Success"] = json!(false);
        assert!(parse_balance(&body).is_err());
        body["Success"] = json!(true);
        for bad in [
            json!(null),
            json!("12x"),
            json!("1."),
            json!("NaN"),
            json!("--0"),
        ] {
            body["Data"]["AvailableAmount"] = bad;
            assert!(parse_balance(&body).is_err());
        }
        body["Data"]["AvailableAmount"] = json!("0");
        body["Data"]["Currency"] = json!("bad");
        assert!(parse_balance(&body).is_err());
    }

    fn row() -> Value {
        json!({
            "Status":"PayFinish", "Item":"SubscriptionOrder", "SubscriptionType":"Subscription",
            "ProductCode":"sfm", "ProductDetail":"Model Studio", "PaymentTime":"2026-02-08 10:22:33",
            "CashAmount":12.100001, "DeductedByPrepaidCard":0.20, "DeductedByCoupons":5.50,
            "PaymentAmount":66.67, "PretaxAmount":130, "Currency":"CNY", "RecordID":"1234",
            "SubOrderId":"5678", "OwnerID":"not-returned"
        })
    }

    #[test]
    fn request_inputs_are_narrow() {
        for product in ["sfm", "dashscope", "bailian"] {
            assert!(valid_request("2026-09", product));
        }
        assert!(!valid_request("2026-09", "ecs"));
        for bad in [
            "2026-00",
            "2026-13",
            "2026-+1",
            "2026-1",
            "--debug",
            "2026-01 --debug",
        ] {
            assert!(!valid_request(bad, "sfm"));
        }
    }

    #[test]
    fn invoice_totals_are_decimal_and_only_order_fields_leave_native() {
        let paid = purchase(&row(), "sfm").unwrap().unwrap();
        assert_eq!(
            serde_json::to_value(paid).unwrap(),
            json!({
                "date":"2026-02-08","provider":"阿里云百炼","product":"Model Studio",
                "currency":"CNY","orderId":"1234/5678","amount":"12.300001"
            })
        );
        assert_eq!(micros(&json!(0.000002)), Some(2));
        assert_eq!(micros(&json!("0.0000001")), None);
        assert_eq!(micros(&json!(-23)), None);
        let mut entry = row();
        entry["CashAmount"] = json!(0);
        entry["DeductedByPrepaidCard"] = json!("0.0000");
        assert!(purchase(&entry, "sfm").unwrap().is_none());
        entry["CashAmount"] = json!(120);
        entry["SubOrderId"] = Value::Null;
        let order = purchase(&entry, "sfm").unwrap().unwrap();
        assert_eq!(order.amount, "120");
        assert_eq!(order.order_id, "1234");
    }

    #[test]
    fn usage_unpaid_refunds_and_other_products_are_not_orders() {
        for (field, value) in [
            ("Status", "PayUnsettle"),
            ("Item", "Refund"),
            ("Item", "PayAsYouGoBill"),
            ("SubscriptionType", "PayAsYouGo"),
            ("ProductCode", "ecs"),
        ] {
            let mut entry = row();
            entry[field] = json!(value);
            assert!(purchase(&entry, "sfm").unwrap().is_none());
        }
        let mut entry = row();
        entry["PaymentTime"] = json!("2026-02-29 06:00:00");
        assert!(purchase(&entry, "sfm").is_err());
    }

    #[test]
    fn reject_partial_pages_and_wrong_billing_cycle() {
        let mut orders = Vec::new();
        let mut root = json!({"Success":true,"Data":{"BillingCycle":"2026-02","PageNum":2,
            "TotalCount":101,"Items":{"Item":[row()]}}});
        assert!(parse_page(&root, "2026-01", "sfm", 2, &mut orders).is_err());
        assert!(parse_page(&root, "2026-02", "sfm", 1, &mut orders).is_err());
        assert_eq!(parse_page(&root, "2026-02", "sfm", 2, &mut orders), Ok(101));
        assert_eq!(orders.len(), 1);
        root["Data"]["TotalCount"] = json!(102);
        assert!(parse_page(&root, "2026-02", "sfm", 2, &mut orders).is_err());
        root["Success"] = json!(false);
        assert!(parse_page(&root, "2026-02", "sfm", 2, &mut orders).is_err());
    }
}
