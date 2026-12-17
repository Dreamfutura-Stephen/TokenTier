//! Forward chat events as they arrive. Only retain a bounded unfinished line
//! and accounting fields, never the accumulated assistant reply or tool calls.
use serde_json::{json, Value};
use std::{future::poll_fn, task::Poll};
use warp::{
    http::{Response, StatusCode},
    hyper::Body,
};

pub(super) enum UpstreamBody {
    Json(String),
    Events(reqwest::Response),
}

impl UpstreamBody {
    pub async fn read(response: reqwest::Response) -> Self {
        if response
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| {
                v.split(';')
                    .next()
                    .unwrap_or("")
                    .trim()
                    .eq_ignore_ascii_case("text/event-stream")
            })
        {
            return Self::Events(response);
        }
        Self::Json(
            response
                .text()
                .await
                .unwrap_or_else(|_| r#"{"error":"failed to read upstream response"}"#.into()),
        )
    }

    pub fn relay(
        self,
        status: StatusCode,
        completed: impl FnOnce(Option<Value>, StatusCode) + Send + 'static,
    ) -> Response<Body> {
        let builder = Response::builder().status(status);
        match self {
            Self::Json(text) => {
                completed(serde_json::from_str(&text).ok(), status);
                builder
                    .header("content-type", "application/json")
                    .body(text.into())
                    .unwrap()
            }
            Self::Events(mut response) => {
                let (mut tx, body) = Body::channel();
                tokio::spawn(async move {
                    let mut stats = EventStats::default();
                    let result = loop {
                        // Observe disconnects even while the upstream is silent.
                        // Hyper's ready check registers the channel-close waker.
                        let chunk = tokio::select! {
                            _ = poll_fn(|cx| match tx.poll_ready(cx) {
                                Poll::Ready(Err(_)) => Poll::Ready(()),
                                _ => Poll::Pending,
                            }) => break StatusCode::from_u16(499).unwrap(),
                            chunk = response.chunk() => chunk,
                        };
                        match chunk {
                            Ok(Some(bytes)) => {
                                stats.push(&bytes);
                                if tx.send_data(bytes).await.is_err() {
                                    break StatusCode::from_u16(499).unwrap();
                                }
                            }
                            Ok(None) => break status,
                            Err(_) => {
                                tx.abort();
                                break StatusCode::BAD_GATEWAY;
                            }
                        }
                    };
                    stats.push(b"\n");
                    completed(stats.summary, result);
                });
                builder
                    .header("content-type", "text/event-stream")
                    .body(body)
                    .unwrap()
            }
        }
    }
}

#[derive(Default)]
struct EventStats {
    line: Vec<u8>,
    skip_line: bool,
    summary: Option<Value>,
}

impl EventStats {
    fn push(&mut self, bytes: &[u8]) {
        for part in bytes.split_inclusive(|b| *b == b'\n') {
            self.skip_line |= self.line.len() + part.len() > 64 * 1024;
            if !self.skip_line {
                self.line.extend_from_slice(part);
            }
            if part.ends_with(b"\n") {
                if !self.skip_line {
                    self.observe();
                }
                self.skip_line = false;
                self.line.clear();
            }
        }
    }

    fn observe(&mut self) {
        let Some(payload) = self.line.strip_prefix(b"data:") else {
            return;
        };
        let Ok(mut event) = serde_json::from_slice::<Value>(payload) else {
            return;
        };
        if let Some(model) = crate::usage_parser::label(&event["model"]) {
            self.summary.get_or_insert_with(|| json!({}))["model"] = model.into();
        }
        if event["usage"].is_object() {
            self.summary.get_or_insert_with(|| json!({}))["usage"] = event["usage"].take();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_events_keep_last_usage_and_model_without_reply_content() {
        let mut stats = EventStats::default();
        for byte in b"data: {\"model\":\"test\",\"content\":\"secret\",\"usage\":null}\r\n\r\n" {
            stats.push(&[*byte]);
        }
        stats.push(&vec![b'x'; 65537]);
        stats.push(b"\ndata:{\"usage\":{\"prompt_tokens\":3,");
        stats.push(b"\"completion_tokens\":2}}\n\ndata: [DONE]\n\n");
        assert_eq!(
            stats.summary,
            Some(json!({"model":"test","usage":{"prompt_tokens":3,"completion_tokens":2}}))
        );
    }

    #[tokio::test]
    async fn downstream_cancellation_releases_an_idle_stream() {
        let (_upstream, body) = Body::channel();
        let response = Response::builder()
            .header("content-type", "text/event-stream")
            .body(body)
            .unwrap();
        let (done, result) = tokio::sync::oneshot::channel();
        let output = UpstreamBody::read(response.into())
            .await
            .relay(StatusCode::OK, move |_, status| done.send(status).unwrap());
        tokio::task::yield_now().await;
        drop(output);
        let status = tokio::time::timeout(std::time::Duration::from_secs(1), result)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(status.as_u16(), 499);
    }

    #[tokio::test]
    async fn streams_first_event_before_completion() {
        use warp::hyper::body::HttpBody;
        let (mut upstream, body) = Body::channel();
        let response = Response::builder()
            .header("content-type", "text/event-stream")
            .body(body)
            .unwrap();
        let (done, stats) = tokio::sync::oneshot::channel();
        let mut output = UpstreamBody::read(response.into())
            .await
            .relay(StatusCode::OK, move |event, _| done.send(event).unwrap())
            .into_body();
        upstream.send_data("data: {}\n\n".into()).await.unwrap();
        let first = tokio::time::timeout(std::time::Duration::from_secs(2), output.data())
            .await
            .unwrap();
        assert_eq!(&first.unwrap().unwrap()[..], b"data: {}\n\n");
        drop(upstream);
        assert!(output.data().await.is_none());
        assert!(stats.await.unwrap().is_none());
    }
}
