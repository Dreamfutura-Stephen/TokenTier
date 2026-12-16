//! Project successful media responses onto accounting fields only. Request content
//! can disambiguate a rate, but requested quantities are never usage evidence.
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Default, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaUsage {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub generated_images: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input_images: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub characters: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_input_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_input_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audio_input_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_output_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_output_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audio_output_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cached_image_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cached_audio_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_seconds: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resolution: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub has_video_input: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub generate_audio: Option<bool>,
}

fn family(model: &str) -> Option<&'static str> {
    if model.len() > 160
        || !model
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-._/".contains(&b))
    {
        return None;
    }
    let id = model.rsplit('/').next()?;
    let lowercase;
    let id = if id.bytes().any(|b| b.is_ascii_uppercase()) {
        lowercase = id.to_ascii_lowercase();
        &lowercase
    } else {
        id
    };
    let id = id
        .strip_prefix("doubao-")
        .or_else(|| id.strip_prefix("dreamina-"))
        .or_else(|| id.strip_prefix("dola-"))
        .unwrap_or(id);
    [
        "seedance",
        "seedream",
        "grok-imagine-image",
        "grok-imagine-video",
        "gpt-image",
        "gpt-audio",
        "gpt-4o-transcribe",
        "gpt-4o-mini-transcribe",
        "gpt-4o-tts",
        "gpt-4o-mini-tts",
        "gpt-live-transcribe",
        "gpt-transcribe",
        "whisper-1",
        "tts-1",
    ]
    .into_iter()
    .find(|prefix| {
        id.strip_prefix(prefix)
            .is_some_and(|tail| tail.is_empty() || tail.starts_with('-'))
    })
}

pub fn is_seedance(model: &str) -> bool {
    family(model) == Some("seedance")
}

pub fn is_media_model(model: &str) -> bool {
    family(model).is_some()
}

pub fn completed(response: &Value) -> bool {
    if !response["error"].is_null() || response["done"] == false || response["success"] == false {
        return false;
    }
    match &response["status"] {
        Value::Null => true,
        Value::Number(n) => matches!(n.as_u64(), Some(200 | 201)),
        Value::String(status) => matches!(
            status.to_ascii_lowercase().as_str(),
            "200" | "201" | "ok" | "completed" | "succeeded" | "success" | "done" | "finished"
        ),
        _ => false,
    }
}

fn video_reference(request: &Value) -> Option<bool> {
    let parts = request["content"].as_array()?;
    if parts
        .iter()
        .any(|p| p["type"] == "video_url" || p["type"] == "video")
    {
        return Some(true);
    }
    (!parts.is_empty()
        && parts
            .iter()
            .all(|p| matches!(p["type"].as_str(), Some("text" | "image_url" | "audio_url"))))
    .then_some(false)
}

fn is_image(value: &Value) -> bool {
    ["url", "b64_json"]
        .iter()
        .any(|key| value[key].as_str().is_some_and(|s| !s.is_empty()))
        && value["error"].is_null()
}

fn resolution(s: &str) -> Option<String> {
    if s.len() > 11 {
        return None;
    }
    let label = s.to_ascii_lowercase();
    if !matches!(
        label.as_str(),
        "360p" | "480p" | "720p" | "1080p" | "1440p" | "2160p" | "1k" | "2k" | "4k"
    ) {
        let (width, height) = label.split_once('x')?;
        for n in [width, height] {
            if n.starts_with('0')
                || !n.bytes().all(|b| b.is_ascii_digit())
                || n.parse::<u16>().is_err()
            {
                return None;
            }
        }
    }
    Some(label)
}

// A mixed-resolution batch has no single per-image rate.
fn image_size(images: &[Value], count: Option<u64>) -> Option<String> {
    if images.is_empty() || count != Some(images.len() as u64) {
        return None;
    }
    let size = images.first()?["size"].as_str()?;
    images
        .iter()
        .all(|img| is_image(img) && img["size"] == size)
        .then(|| resolution(size))?
}

fn input_images(request: &Value) -> Option<u64> {
    let mut n = 0;
    for key in [
        "image",
        "images",
        "reference_images",
        "last_frame",
        "keyframes",
    ] {
        let valid = |value: &Value| {
            is_image(value)
                || value.as_str().is_some_and(|s| !s.is_empty())
                || is_image(&value["image"])
        };
        n += match &request[key] {
            Value::Null => 0,
            Value::Array(items) if items.iter().all(valid) => items.len() as u64,
            item if valid(item) => 1,
            _ => return None,
        };
    }
    (n > 0 || request["prompt"].is_string()).then_some(n)
}

// Also accepts an agent's last_token_usage object without a response wrapper.
pub fn extract(model: &str, response: &Value, request: Option<&Value>) -> Option<MediaUsage> {
    let id = family(model)?;
    if !completed(response) {
        return None;
    }
    let usage = response.get("usage").unwrap_or(response);
    let request = request.unwrap_or(&Value::Null);
    let mut result = match response.get("media").or_else(|| usage.get("media")) {
        Some(media) if !media.is_null() => MediaUsage::deserialize(media).ok()?,
        _ => MediaUsage::default(),
    };
    // The Transcriptions API uses singular "token", unlike Images and Responses.
    let input = usage
        .get("input_tokens_details")
        .or_else(|| usage.get("input_token_details"))
        .unwrap_or(&usage["prompt_tokens_details"]);
    let output = usage
        .get("output_tokens_details")
        .unwrap_or(&usage["completion_tokens_details"]);
    let cached = &input["cached_tokens_details"];
    for (field, raw) in [
        (&mut result.generated_images, &usage["generated_images"]),
        (&mut result.input_images, &usage["input_images"]),
        (&mut result.characters, &usage["characters"]),
        (&mut result.text_input_tokens, &input["text_tokens"]),
        (&mut result.image_input_tokens, &input["image_tokens"]),
        (&mut result.audio_input_tokens, &input["audio_tokens"]),
        (&mut result.text_output_tokens, &output["text_tokens"]),
        (&mut result.image_output_tokens, &output["image_tokens"]),
        (&mut result.audio_output_tokens, &output["audio_tokens"]),
        (&mut result.cached_image_tokens, &cached["image_tokens"]),
        (&mut result.cached_audio_tokens, &cached["audio_tokens"]),
    ] {
        if !raw.is_null() {
            let count = raw.as_u64()?;
            if field.is_some_and(|n| n != count) {
                return None;
            }
            *field = Some(count);
        }
    }
    result.duration_seconds = result
        .duration_seconds
        .or_else(|| {
            [
                &usage["duration_seconds"],
                &usage["seconds"],
                &usage["duration"],
                &response["video"]["duration"],
                &response["duration_seconds"],
                &response["duration"],
            ]
            .iter()
            .find(|v| !v.is_null())?
            .as_f64()
        })
        .filter(|n| n.is_finite() && *n >= 0.0);
    let image = matches!(id, "seedream" | "gpt-image" | "grok-imagine-image");
    let images = response["data"].as_array().filter(|_| image);
    if result.generated_images.is_none() {
        result.generated_images = images
            .map(|items| items.iter().filter(|img| is_image(img)).count() as u64)
            .filter(|n| *n > 0);
    }
    // An asynchronous job ID alone does not prove that output was generated.
    if result == MediaUsage::default()
        && usage["completion_tokens"].as_u64().is_none()
        && usage["output_tokens"].as_u64().is_none()
    {
        return None;
    }
    result.resolution =
        if images.is_some_and(|items| items.iter().any(|img| !img["size"].is_null())) {
            image_size(images?, result.generated_images)
        } else {
            result
                .resolution
                .as_deref()
                .or_else(|| {
                    [
                        &usage["resolution"],
                        &response["resolution"],
                        &request["resolution"],
                    ]
                    .iter()
                    .find(|v| !v.is_null())?
                    .as_str()
                })
                .and_then(resolution)
        };
    if id == "seedream" || id.starts_with("grok-imagine-") {
        result.input_images = result.input_images.or_else(|| input_images(request));
    }
    if matches!(id, "seedance" | "grok-imagine-video") {
        if result.has_video_input.is_none() {
            result.has_video_input = match usage
                .get("has_video_input")
                .or_else(|| response.get("has_video_input"))
            {
                Some(v) => v.as_bool(),
                None if id == "seedance" => video_reference(request),
                None if ["video", "video_url", "reference_videos"]
                    .iter()
                    .any(|key| !request[key].is_null()) =>
                {
                    Some(true)
                }
                None if request["prompt"].is_string() || !request["image"].is_null() => Some(false),
                _ => None,
            };
        }
        result.generate_audio = result.generate_audio.or_else(|| {
            [
                &usage["generate_audio"],
                &response["generate_audio"],
                &request["generate_audio"],
            ]
            .iter()
            .find(|v| !v.is_null())?
            .as_bool()
        });
    }
    (result != MediaUsage::default()).then_some(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn typed_media_only_no_prompts_urls_or_requested_output() {
        let request = json!({"prompt":"private", "n":4, "image":["secret","other"]});
        let mut response = json!({"data":[{"url":"private","size":"2048x2048"},{"b64_json":"private","size":"2048x2048"}]});
        let model = "Doubao-Seedream-5-5-261028";
        let media = extract(model, &response, Some(&request)).unwrap();
        assert_eq!(
            serde_json::to_value(media).unwrap(),
            json!({"generatedImages":2,"inputImages":2,"resolution":"2048x2048"})
        );
        response["data"][1]["size"] = json!("4096x4096");
        assert!(extract(model, &response, None)
            .unwrap()
            .resolution
            .is_none());
        response["data"][1]["size"] = Value::Null;
        assert!(extract(model, &response, None)
            .unwrap()
            .resolution
            .is_none());
        let zero_input = extract(model, &response, Some(&json!({"prompt":"private"}))).unwrap();
        assert_eq!(zero_input.input_images, Some(0));
        assert!(extract(model, &json!({"id":"xyz"}), Some(&request)).is_none());
        assert!(extract("gpt-4o", &response, Some(&request)).is_none());
        assert!(extract("https://example.org/gpt-image-2", &response, Some(&request)).is_none());
    }

    #[test]
    fn transcriptions_use_singular_input_token_details() {
        let response = json!({"usage": {
            "type": "tokens", "input_tokens": 50, "output_tokens": 12, "total_tokens": 62,
            "input_token_details": {"audio_tokens": 46, "text_tokens": 4}
        }});
        let media = extract("gpt-4o-mini-transcribe", &response, None).unwrap();
        assert_eq!(media.audio_input_tokens, Some(46));
        assert_eq!(media.text_input_tokens, Some(4));
        assert_eq!(crate::billing_config::usage(Some(&response)).total, 62);
    }

    #[test]
    fn reported_modalities_are_subsets_of_provider_token_totals() {
        let response = json!({"usage":{"input_tokens_details":{"text_tokens":30,"image_tokens":25,"cached_tokens":15,
            "cached_tokens_details":{"image_tokens":10}},"output_tokens_details":{"image_tokens":85},"output_tokens":85,"input_tokens":55}});
        let media = extract("openai/gpt-image-2-2026-04-21", &response, None).unwrap();
        assert_eq!(
            serde_json::to_value(media).unwrap(),
            json!({"textInputTokens":30,"imageInputTokens":25,"imageOutputTokens":85,"cachedImageTokens":10})
        );
        let usage = crate::billing_config::usage(Some(&response));
        assert_eq!(
            (usage.input, usage.read, usage.output, usage.total),
            (40, Some(15), 85, 140)
        );
        let raw = json!({"prompt_tokens_details":{"audio_tokens":25},"completion_tokens_details":{"audio_tokens":18,"text_tokens":3}});
        let audio = extract("gpt-audio-1.5", &raw, None).unwrap();
        assert_eq!(
            (
                audio.audio_input_tokens,
                audio.audio_output_tokens,
                audio.text_output_tokens
            ),
            (Some(25), Some(18), Some(3))
        );
    }

    #[test]
    fn tracked_video_requires_completed_usage_not_submission_parameters() {
        let model = "dreamina-seedance-2-0-260128";
        let mut request = json!({"resolution":"720p","generate_audio":false,"duration":15,"content":[{"type":"image_url"}]});
        let mut response = json!({"status":"succeeded","usage":{"completion_tokens":50000}});
        let media = extract(model, &response, Some(&request)).unwrap();
        assert_eq!(
            serde_json::to_value(media).unwrap(),
            json!({"resolution":"720p","hasVideoInput":false,"generateAudio":false})
        );
        request["content"][0]["type"] = json!("video_url");
        assert_eq!(
            extract(model, &response, Some(&request))
                .unwrap()
                .has_video_input,
            Some(true)
        );
        assert!(extract(model, &response, None).is_none());
        for status in ["running", "pending", "failed", "cancelled"] {
            response["status"] = json!(status);
            assert!(extract(model, &response, Some(&request)).is_none());
        }
        assert!(extract(model, &json!({"done":false,"duration":15}), Some(&request)).is_none());
        assert!(extract(
            model,
            &json!({"error":{"code":500},"duration":15}),
            Some(&request)
        )
        .is_none());
    }

    #[test]
    fn xai_input_counts_and_video_duration_require_evidence() {
        let model = "grok-imagine-video-1.5";
        let response = json!({"status":"done","video":{"duration":8.5, "url":"redacted"}});
        let request =
            json!({"resolution":"720p","prompt":"private","reference_images":[{"url":"private"}]});
        let values = extract(model, &response, Some(&request)).unwrap();
        assert_eq!(
            serde_json::to_value(values).unwrap(),
            json!({"resolution":"720p","durationSeconds":8.5,"inputImages":1,"hasVideoInput":false})
        );
        let unknown = extract(model, &response, None).unwrap();
        assert_eq!(
            (unknown.input_images, unknown.has_video_input),
            (None, None)
        );
        let edit = extract(
            model,
            &response,
            Some(&json!({"prompt":"private", "video":{"url":"private"}})),
        )
        .unwrap();
        assert_eq!(edit.has_video_input, Some(true));
    }

    #[test]
    fn accepts_normalized_counters_and_rejects_invalid_values() {
        let model = "dola-seedream-5-0-flash-260915";
        let raw = json!({"usage":{"generated_images":3}, "media":{"resolution":"https://private","prompt":"secret"}});
        assert_eq!(
            serde_json::to_value(extract(model, &raw, None)).unwrap(),
            json!({"generatedImages":3})
        );
        assert!(extract(model, &json!({"media":{"generatedImages":-1}}), None).is_none());
        assert!(extract(
            model,
            &json!({"usage":{"generated_images":3},"media":{"generatedImages":5}}),
            None
        )
        .is_none());
        assert_eq!(
            extract("tts-1-hd", &json!({"media":{"characters":12}}), None)
                .unwrap()
                .characters,
            Some(12)
        );
        assert_eq!(
            extract(
                "whisper-1",
                &json!({"usage":{"type":"duration","seconds":62}}),
                None
            )
            .unwrap()
            .duration_seconds,
            Some(62.0)
        );
        assert_eq!(
            extract(
                "gpt-transcribe",
                &json!({"media":{"durationSeconds":2.25}}),
                None
            )
            .unwrap()
            .duration_seconds,
            Some(2.25)
        );
    }
}
