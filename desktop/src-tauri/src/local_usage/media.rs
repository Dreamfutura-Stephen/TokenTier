//! Opt-in local media receipts. A task can be polled repeatedly or copied
//! between files. Only a completed result contributes a provider-scoped ID.
use crate::{
    billing_config::usage_for_model,
    media_usage::{completed, extract, is_media_model},
    usage_parser::{fingerprint, label, recorded_plan, timestamp, Bill, Event},
};
use serde_json::Value;

fn bill(row: &Value) -> Option<Box<Bill>> {
    let amount = row["billed_amount"].as_str()?.trim();
    let currency = row["billed_currency"].as_str()?.trim();
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    let valid = amount
        .split_once('.')
        .map_or_else(|| digits(amount), |(a, b)| digits(a) && digits(b));
    if !valid
        || amount.len() > 48
        || currency.len() != 3
        || !currency.bytes().all(|b| b.is_ascii_uppercase())
    {
        return None;
    }
    Some(Box::new(Bill {
        billed_amount: amount.into(),
        billed_currency: currency.into(),
    }))
}

pub(super) fn parse(mut row: Value) -> Option<Event> {
    if !completed(&row) {
        return None;
    }
    let mut nested = row.get_mut("response").map(Value::take);
    if let Some(response) = &mut nested {
        if !response.is_object() || !completed(response) {
            return None;
        }
        if let Some(media) = row.get_mut("media") {
            response["media"] = media.take();
        }
    }
    let response = nested.as_ref().unwrap_or(&row);
    let model = label(&response["model"]).or_else(|| label(&row["model"]))?;
    if !is_media_model(&model) {
        return None;
    }
    let provider = label(&row["provider"]).filter(|name| {
        name.chars()
            .all(|c| c.is_alphanumeric() || "-_. ·".contains(c))
    });
    let task = label(&row["id"]).or_else(|| label(&response["id"]))?;
    let id = fingerprint((provider.as_deref().unwrap_or_default().to_lowercase(), task));
    let timestamp_secs = timestamp(&row["timestamp"])
        .or_else(|| timestamp(&response["created_at"]))
        .or_else(|| timestamp(&response["created"]))
        .filter(|timestamp| *timestamp <= 253_402_300_799)?;
    let usage = usage_for_model(&model, Some(response));
    let media = extract(&model, response, row.get("request")).map(Box::new);
    let bill = bill(&row);
    if !usage.available && media.is_none() && bill.is_none() {
        return None;
    }
    Some(Event {
        id: format!("{id:016x}"),
        timestamp_secs,
        model,
        provider,
        plan_type: recorded_plan(&[&row, response], Some("api")),
        plan_label: None,
        input: (usage.available && !usage.output_only).then_some(usage.input),
        output: usage.available.then_some(usage.output),
        total: usage.available.then_some(usage.total),
        cache_read: usage.available.then_some(usage.read).flatten(),
        cache_write: usage.available.then_some(usage.write).flatten(),
        cache_write_long: usage.available.then_some(usage.write_long).flatten(),
        media,
        bill,
    })
}
