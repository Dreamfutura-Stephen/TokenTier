// Only fetch public documentation. No model names, prompts, credentials or account data.
use std::time::Duration;

fn url(source: &str) -> Option<&'static str> {
    match source {
        "openai" => Some("https://developers.openai.com/api/docs/pricing.md"),
        "anthropic" => Some("https://platform.claude.com/docs/en/about-claude/pricing.md"),
        "deepseek" => Some("https://api-docs.deepseek.com/quick_start/pricing.md"),
        "google" => Some("https://aistudio.google.com/docs/pricing.md"),
        "zai" => Some("https://docs.z.ai/guides/overview/pricing.md"),
        "minimax" => Some("https://platform.minimax.io/docs/pricing/overview.md"),
        "moonshot" => Some("https://platform.kimi.ai/docs/pricing/chat"),
        "qwen" => Some("https://www.alibabacloud.com/help/en/model-studio/model-pricing.md"),
        "xai" => Some("https://docs.grok.com/developers/models.md"),
        "mistral" => Some("https://docs.mistral.ai/llms/inference/pricing/llms.txt"),
        "doubao" => Some("https://docs.volcengine.com/docs/ark/model-pricing"),
        "byteplus" => Some("https://docs.byteplus.com/en/docs/ModelArk/model-pricing"),
        _ => None,
    }
}

#[tauri::command]
pub async fn fetch_price_sheet(source: String) -> Result<String, &'static str> {
    // Kimi exposes token rates only in its HTML page. The full Qwen and
    // BytePlus reference pages exceed the default 512 KiB response cap.
    let (accept, limit) = match source.as_str() {
        "moonshot" => ("text/html", 512 * 1024),
        "qwen" => ("text/markdown", 1024 * 1024),
        "byteplus" => ("text/markdown", 2 * 1024 * 1024),
        _ => ("text/markdown", 512 * 1024),
    };
    let endpoint = url(&source).ok_or("unsupported")?;
    let mut response = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "client")?
        .get(endpoint)
        .header(reqwest::header::ACCEPT, accept)
        .send()
        .await
        .map_err(|_| "network")?;
    if response.status() != reqwest::StatusCode::OK {
        return Err("status");
    }
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "network")? {
        if data.len() + chunk.len() > limit {
            return Err("size");
        }
        data.extend_from_slice(&chunk);
    }
    String::from_utf8(data).map_err(|_| "encoding")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_fixed_public_pricing_sources() {
        for source in [
            "openai",
            "anthropic",
            "deepseek",
            "google",
            "zai",
            "minimax",
            "moonshot",
            "qwen",
            "xai",
            "mistral",
            "doubao",
            "byteplus",
        ] {
            let endpoint = url(source).unwrap();
            assert!(endpoint.starts_with("https://") && !endpoint.contains(['?', '#', '@']));
        }
        assert!(url("https://example.org").is_none());
        assert!(url("openai?model=gpt").is_none());
    }
}
