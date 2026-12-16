// The UI can select a known vendor, never a destination for the supplied credential.
use reqwest::{header::HeaderValue, Client, RequestBuilder, StatusCode};
use serde_json::Value;
use std::{collections::HashSet, time::Duration};

fn endpoint(provider: &str) -> Result<&'static str, &'static str> {
    match provider {
        "openai" => Ok("https://api.openai.com/v1/models"),
        "anthropic" => Ok("https://api.anthropic.com/v1/models"),
        "google" => Ok("https://generativelanguage.googleapis.com/v1beta/models"),
        "deepseek" => Ok("https://api.deepseek.com/models"),
        "moonshot" => Ok("https://api.moonshot.cn/v1/models"),
        "kimi" => Ok("https://api.moonshot.ai/v1/models"),
        "xai" => Ok("https://api.x.ai/v1/models"),
        "mistral" => Ok("https://api.mistral.ai/v1/models"),
        _ => Err("unsupported"),
    }
}

fn request(
    client: &Client,
    provider: &str,
    key: &str,
    cursor: Option<&str>,
) -> Result<RequestBuilder, &'static str> {
    let request = client.get(endpoint(provider)?);
    if key.is_empty() || key.len() > 4096 || !key.bytes().all(|b| b.is_ascii_graphic()) {
        return Err("missing_key");
    }
    let mut secret = HeaderValue::from_str(key).map_err(|_| "missing_key")?;
    secret.set_sensitive(true);
    Ok(match provider {
        "google" => request
            .header("x-goog-api-key", secret)
            .query(&[("pageSize", "100")])
            .query(&[("pageToken", cursor)]),
        "anthropic" => request
            .header("x-api-key", secret)
            .header("anthropic-version", "2023-06-01")
            .query(&[("limit", "100")])
            .query(&[("after_id", cursor)]),
        _ => request.bearer_auth(key),
    })
}

// Prefer explicit capabilities. OpenAI-compatible lists often expose only an ID.
fn chat_id<'a>(provider: &str, model: &'a Value) -> Option<&'a str> {
    let id = match provider {
        "google" => {
            if !model["supportedGenerationMethods"]
                .as_array()?
                .iter()
                .any(|method| method == "generateContent")
            {
                return None;
            }
            model["name"].as_str()?.strip_prefix("models/")?
        }
        "mistral" if model["capabilities"]["completion_chat"] != true => return None,
        _ => model["id"].as_str()?,
    };
    if id.is_empty()
        || id.len() > 160
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-._".contains(&b))
    {
        return None;
    }
    let lower = id.to_ascii_lowercase();
    if provider == "openai"
        && !(lower.starts_with("gpt-")
            || lower.starts_with("chatgpt-")
            || lower.starts_with("codex-")
            || (lower.starts_with('o') && lower.as_bytes().get(1).is_some_and(u8::is_ascii_digit)))
    {
        return None;
    }
    if model["lifecycle"] == "retired"
        || [
            "embed",
            "moderation",
            "image",
            "imagine",
            "audio",
            "video",
            "voice",
            "realtime",
            "transcribe",
            "tts",
            "instruct",
        ]
        .iter()
        .any(|part| lower.contains(part))
    {
        return None;
    }
    Some(id)
}

fn parse_page(
    provider: &str,
    page: &Value,
    key: &str,
    ids: &mut Vec<String>,
    seen: &mut HashSet<String>,
) -> Result<Option<String>, &'static str> {
    let field = if provider == "google" {
        "models"
    } else {
        "data"
    };
    for model in page[field].as_array().ok_or("invalid")? {
        if let Some(id) = chat_id(provider, model) {
            if !id.contains(key) && seen.insert(id.to_owned()) {
                ids.push(id.to_owned());
            }
        }
    }
    let cursor = match provider {
        "google" if !page["nextPageToken"].is_null() && page["nextPageToken"] != "" => {
            &page["nextPageToken"]
        }
        "anthropic" if page["has_more"] == true => &page["last_id"],
        _ => return Ok(None),
    };
    let cursor = cursor
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 4096 && !s.contains(key))
        .ok_or("invalid")?;
    Ok(Some(cursor.to_owned()))
}

#[tauri::command]
pub async fn fetch_provider_models(
    provider_id: String,
    api_key: String,
) -> Result<Vec<String>, &'static str> {
    let key = api_key.trim();
    let client = Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| "network")?;
    let mut cursor = None;
    let mut ids = Vec::new();
    let mut seen = HashSet::new();
    let mut remaining = 2 * 1024 * 1024;
    for _ in 0..5 {
        let mut response = request(&client, &provider_id, key, cursor.as_deref())?
            .send()
            .await
            .map_err(|_| "network")?;
        match response.status() {
            StatusCode::OK => (),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => return Err("unauthorized"),
            StatusCode::TOO_MANY_REQUESTS => return Err("rate_limit"),
            _ => return Err("status"),
        }
        let mut data = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| "network")? {
            if chunk.len() > remaining {
                return Err("size");
            }
            remaining -= chunk.len();
            data.extend_from_slice(&chunk);
        }
        let page = serde_json::from_slice(&data).map_err(|_| "invalid")?;
        let next = parse_page(&provider_id, &page, key, &mut ids, &mut seen)?;
        if next.is_none() {
            return Ok(ids);
        }
        if next == cursor {
            return Err("invalid");
        }
        cursor = next;
    }
    Err("size")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn provider_identity_and_custom_endpoints_survive_config_roundtrip() {
        let mut ch = crate::default_config().channels.remove(0);
        ch.provider_id = Some("qwen".into());
        let value = serde_json::to_value(&ch).unwrap();
        assert_eq!(value["providerId"], "qwen");
        let saved: crate::Channel = serde_json::from_value(value).unwrap();
        assert_eq!(saved.provider_id, ch.provider_id);

        let custom: crate::CustomProvider = serde_json::from_value(json!({
            "id": "custom_1", "name": "Qwen", "desc": "", "type": "OpenAI",
            "base_url": "https://example.org/v1", "models": []
        }))
        .unwrap();
        let value = serde_json::to_value(custom).unwrap();
        assert_eq!(value["baseUrl"], "https://example.org/v1");
        assert!(serde_json::from_value::<crate::CustomProvider>(value).is_ok());
    }

    #[test]
    fn fixed_destinations_and_header_only_keys() {
        let client = Client::new();
        for provider in [
            "openai",
            "anthropic",
            "google",
            "deepseek",
            "moonshot",
            "kimi",
            "xai",
            "mistral",
        ] {
            let req = request(&client, provider, "private", None)
                .unwrap()
                .build()
                .unwrap();
            assert_eq!(req.method(), reqwest::Method::GET);
            assert_eq!(req.url().scheme(), "https");
            assert!(req.url().path().ends_with("/models"));
            assert!(!req.url().as_str().contains("private"));
            let header = match provider {
                "google" => "x-goog-api-key",
                "anthropic" => "x-api-key",
                _ => "authorization",
            };
            assert!(req.headers()[header].is_sensitive());
        }
        assert_eq!(endpoint("https://example.org"), Err("unsupported"));
        assert!(request(&client, "google", "", None).is_err());
        assert!(request(&client, "openai", "key\nvalue", None).is_err());
    }

    #[test]
    fn chat_only_ordered_ids() {
        let mut ids = vec![];
        let page = json!({"data":[{"id":"gpt-4o"},{"id":"gpt-image-1"},{"id":"text-embedding-3-small"},{"id":"gpt-4o"},{"id":"o3"},{"id":"gpt-secret"},{"id":"gpt-4o-transcribe"}]});
        assert_eq!(
            parse_page("openai", &page, "secret", &mut ids, &mut HashSet::new()),
            Ok(None)
        );
        assert_eq!(ids, ["gpt-4o", "o3"]);
        assert_eq!(
            chat_id(
                "mistral",
                &json!({"id":"CodeStral","capabilities":{"completion_chat":true}})
            ),
            Some("CodeStral")
        );
        assert_eq!(
            chat_id(
                "mistral",
                &json!({"id":"other","capabilities":{"completion_chat":false}})
            ),
            None
        );
        assert_eq!(chat_id("xai", &json!({"id":"grok-imagine-video"})), None);
    }

    #[test]
    fn pagination_uses_opaque_cursors() {
        let mut ids = vec![];
        let mut seen = HashSet::new();
        let page = json!({"models":[{"name":"models/gemini-flash","supportedGenerationMethods":["generateContent"]},{"name":"models/embedding","supportedGenerationMethods":["embedContent"]}],"nextPageToken":"a&b"});
        assert_eq!(
            parse_page("google", &page, "secret", &mut ids, &mut seen),
            Ok(Some("a&b".into()))
        );
        assert_eq!(ids, ["gemini-flash"]);
        let page = json!({"data":[{"id":"claude-sonnet"}],"has_more":true,"last_id":"id2"});
        assert_eq!(
            parse_page("anthropic", &page, "secret", &mut ids, &mut seen),
            Ok(Some("id2".into()))
        );
        assert_eq!(
            parse_page(
                "anthropic",
                &json!({"data":[],"has_more":true}),
                "secret",
                &mut ids,
                &mut seen
            ),
            Err("invalid")
        );
        let req = request(&Client::new(), "google", "secret", Some("a&b"))
            .unwrap()
            .build()
            .unwrap();
        assert_eq!(req.url().query(), Some("pageSize=100&pageToken=a%26b"));
    }
}
