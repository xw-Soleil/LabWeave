//! AI 面板里的本机 AI 程序（Claude Code、Codex 等）用的白板工具：程序自己在本机开一个
//! MCP 地址（Streamable HTTP，只回 JSON），收到的消息原样交给界面，由界面在开着的白板上执行。
//! 开发版和安装包走同一条路，不依赖 Node 命令行。
//!
//! 只认本机回环地址；每个请求都要带口令（`Authorization: Bearer …`），带 `Origin` 的一律拒绝，
//! 网页即使猜到端口也连不进来。

use crate::project_runtime_bridge::{emit_from_bridge, generate_bridge_token, tokens_match};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Runtime, State};

pub(crate) const LOCAL_AGENT_MCP_EVENT: &str = "local-agent-mcp-message";

const PATH_PREFIX: &str = "/mcp/";
const MAX_HEADER_LINE_BYTES: usize = 8 * 1024;
const MAX_HEADER_LINES: usize = 100;
const MAX_BODY_BYTES: usize = 16 * 1024 * 1024;
/// 工具最慢的是联网搜图、读长 PDF；界面没答复（例如窗口刷新了）时不能让程序一直等
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(600);

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LocalAgentMcpMessage {
    /// 要答复的请求才有；通知（例如取消）没有
    request_id: Option<String>,
    binding: String,
    message: Value,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LocalAgentMcpEndpoint {
    /// 后面接上白板的绑定名就是完整地址
    url_prefix: String,
    token: String,
}

type MessageEmitter = dyn Fn(LocalAgentMcpMessage) -> Result<(), ()> + Send + Sync;
type Pending = Arc<Mutex<HashMap<String, Sender<Value>>>>;

struct Context {
    token: String,
    pending: Pending,
    emit: Box<MessageEmitter>,
    next_request: AtomicU64,
    response_timeout: Duration,
}

pub(crate) struct LocalAgentMcpServer {
    url_prefix: String,
    context: Arc<Context>,
}

impl LocalAgentMcpServer {
    pub(crate) fn start<R: Runtime>(app: AppHandle<R>) -> std::io::Result<Arc<Self>> {
        Self::start_with_emitter(
            move |message| emit_from_bridge(&app, LOCAL_AGENT_MCP_EVENT, message),
            RESPONSE_TIMEOUT,
        )
    }

    fn start_with_emitter(
        emit: impl Fn(LocalAgentMcpMessage) -> Result<(), ()> + Send + Sync + 'static,
        response_timeout: Duration,
    ) -> std::io::Result<Arc<Self>> {
        let listener = TcpListener::bind(("127.0.0.1", 0))?;
        let url_prefix = format!("http://{}{PATH_PREFIX}", listener.local_addr()?);
        let context = Arc::new(Context {
            token: generate_bridge_token()?,
            pending: Arc::new(Mutex::new(HashMap::new())),
            emit: Box::new(emit),
            next_request: AtomicU64::new(1),
            response_timeout,
        });
        let server = Arc::new(Self {
            url_prefix,
            context: Arc::clone(&context),
        });
        thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else {
                    break;
                };
                let context = Arc::clone(&context);
                thread::spawn(move || handle_connection(stream, &context));
            }
        });
        Ok(server)
    }

    fn endpoint(&self) -> LocalAgentMcpEndpoint {
        LocalAgentMcpEndpoint {
            url_prefix: self.url_prefix.clone(),
            token: self.context.token.clone(),
        }
    }

    fn respond(&self, request_id: &str, response: Value) -> bool {
        let sender = self
            .context
            .pending
            .lock()
            .ok()
            .and_then(|mut pending| pending.remove(request_id));
        sender.is_some_and(|sender| sender.send(response).is_ok())
    }
}

struct HttpRequest {
    method: String,
    path: String,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

struct HttpResponse {
    status: u16,
    reason: &'static str,
    body: Option<Value>,
    allow: bool,
}

impl HttpResponse {
    fn empty(status: u16, reason: &'static str) -> Self {
        Self {
            status,
            reason,
            body: None,
            allow: false,
        }
    }

    fn json(status: u16, reason: &'static str, body: Value) -> Self {
        Self {
            status,
            reason,
            body: Some(body),
            allow: false,
        }
    }
}

fn handle_connection(stream: TcpStream, context: &Context) {
    let response = match stream.try_clone() {
        Ok(reader) => match read_request(&mut BufReader::new(reader)) {
            Ok(request) => route(request, context),
            Err(response) => response,
        },
        Err(_) => HttpResponse::empty(500, "Internal Server Error"),
    };
    write_response(&stream, &response);
    let _ = stream.shutdown(Shutdown::Both);
}

fn read_request(reader: &mut impl BufRead) -> Result<HttpRequest, HttpResponse> {
    let bad_request = || HttpResponse::empty(400, "Bad Request");
    let request_line = read_line(reader)?.ok_or_else(bad_request)?;
    let mut parts = request_line.split(' ');
    let (Some(method), Some(path)) = (parts.next(), parts.next()) else {
        return Err(bad_request());
    };
    let mut headers = HashMap::new();
    for _ in 0..MAX_HEADER_LINES {
        let line = read_line(reader)?.ok_or_else(bad_request)?;
        if line.is_empty() {
            let body = read_body(reader, &headers)?;
            return Ok(HttpRequest {
                method: method.to_owned(),
                path: path.to_owned(),
                headers,
                body,
            });
        }
        let (name, value) = line.split_once(':').ok_or_else(bad_request)?;
        headers.insert(name.trim().to_ascii_lowercase(), value.trim().to_owned());
    }
    Err(HttpResponse::empty(431, "Request Header Fields Too Large"))
}

/// 读一行，去掉行尾的 CRLF；连接已关闭时返回 None
fn read_line(reader: &mut impl BufRead) -> Result<Option<String>, HttpResponse> {
    let mut line = Vec::new();
    let read = reader
        .take(MAX_HEADER_LINE_BYTES as u64 + 2)
        .read_until(b'\n', &mut line)
        .map_err(|_| HttpResponse::empty(400, "Bad Request"))?;
    if read == 0 {
        return Ok(None);
    }
    if !line.ends_with(b"\n") {
        return Err(HttpResponse::empty(431, "Request Header Fields Too Large"));
    }
    while line
        .last()
        .is_some_and(|byte| *byte == b'\n' || *byte == b'\r')
    {
        line.pop();
    }
    String::from_utf8(line)
        .map(Some)
        .map_err(|_| HttpResponse::empty(400, "Bad Request"))
}

fn read_body(
    reader: &mut impl BufRead,
    headers: &HashMap<String, String>,
) -> Result<Vec<u8>, HttpResponse> {
    if headers.contains_key("transfer-encoding") {
        return Err(HttpResponse::empty(411, "Length Required"));
    }
    let Some(length) = headers.get("content-length") else {
        return Ok(Vec::new());
    };
    let length: usize = length
        .parse()
        .map_err(|_| HttpResponse::empty(400, "Bad Request"))?;
    if length > MAX_BODY_BYTES {
        return Err(HttpResponse::empty(413, "Payload Too Large"));
    }
    let mut body = vec![0; length];
    reader
        .read_exact(&mut body)
        .map_err(|_| HttpResponse::empty(400, "Bad Request"))?;
    Ok(body)
}

fn is_valid_binding(binding: &str) -> bool {
    (1..=64).contains(&binding.len())
        && binding
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

fn route(request: HttpRequest, context: &Context) -> HttpResponse {
    // 程序（Node）发请求不带 Origin；带了说明是浏览器里的网页
    if request.headers.contains_key("origin") {
        return HttpResponse::empty(403, "Forbidden");
    }
    let Some(binding) = request
        .path
        .strip_prefix(PATH_PREFIX)
        .filter(|binding| is_valid_binding(binding))
    else {
        return HttpResponse::empty(404, "Not Found");
    };
    let presented = request
        .headers
        .get("authorization")
        .and_then(|value| value.strip_prefix("Bearer "))
        .unwrap_or_default();
    if !tokens_match(presented, &context.token) {
        return HttpResponse::empty(401, "Unauthorized");
    }
    if request.method != "POST" {
        // 不开服务端推送的流，也没有要结束的会话
        return HttpResponse {
            allow: true,
            ..HttpResponse::empty(405, "Method Not Allowed")
        };
    }
    handle_post(binding, &request.body, context)
}

fn handle_post(binding: &str, body: &[u8], context: &Context) -> HttpResponse {
    let Ok(message) = serde_json::from_slice::<Value>(body) else {
        return HttpResponse::json(
            400,
            "Bad Request",
            rpc_error(Value::Null, -32700, "Parse error"),
        );
    };
    if !message.is_object() {
        return HttpResponse::json(
            400,
            "Bad Request",
            rpc_error(Value::Null, -32600, "Batched messages are not supported"),
        );
    }
    let id = message.get("id").cloned().filter(|id| !id.is_null());
    let is_request = id.is_some() && message.get("method").is_some();
    if !is_request {
        // 通知（初始化完成、取消）和对方的答复：转给界面，不用等
        let _ = (context.emit)(LocalAgentMcpMessage {
            request_id: None,
            binding: binding.to_owned(),
            message,
        });
        return HttpResponse::empty(202, "Accepted");
    }
    let id = id.unwrap_or(Value::Null);
    let request_id = context
        .next_request
        .fetch_add(1, Ordering::Relaxed)
        .to_string();
    let (sender, receiver) = mpsc::channel();
    if let Ok(mut pending) = context.pending.lock() {
        pending.insert(request_id.clone(), sender);
    }
    let emitted = (context.emit)(LocalAgentMcpMessage {
        request_id: Some(request_id.clone()),
        binding: binding.to_owned(),
        message,
    });
    let response = emitted
        .ok()
        .and_then(|()| receiver.recv_timeout(context.response_timeout).ok());
    if let Ok(mut pending) = context.pending.lock() {
        pending.remove(&request_id);
    }
    HttpResponse::json(
        200,
        "OK",
        response.unwrap_or_else(|| rpc_error(id, -32603, "LabWeave did not answer")),
    )
}

fn rpc_error(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

fn write_response(mut stream: &TcpStream, response: &HttpResponse) {
    let body = response
        .body
        .as_ref()
        .and_then(|body| serde_json::to_vec(body).ok())
        .unwrap_or_default();
    let mut head = format!(
        "HTTP/1.1 {} {}\r\nContent-Length: {}\r\nConnection: close\r\n",
        response.status,
        response.reason,
        body.len()
    );
    if response.body.is_some() {
        head.push_str("Content-Type: application/json\r\n");
    }
    if response.allow {
        head.push_str("Allow: POST\r\n");
    }
    head.push_str("\r\n");
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(&body);
    let _ = stream.flush();
}

#[tauri::command]
pub(crate) fn local_agent_mcp_endpoint(
    server: State<'_, Arc<LocalAgentMcpServer>>,
) -> LocalAgentMcpEndpoint {
    server.endpoint()
}

#[tauri::command]
pub(crate) fn respond_local_agent_mcp(
    server: State<'_, Arc<LocalAgentMcpServer>>,
    request_id: String,
    response: Value,
) -> bool {
    server.respond(&request_id, response)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::Receiver;

    fn start(timeout: Duration) -> (Arc<LocalAgentMcpServer>, Receiver<LocalAgentMcpMessage>) {
        let (sender, receiver) = mpsc::channel();
        let sender = Mutex::new(sender);
        let server = LocalAgentMcpServer::start_with_emitter(
            move |message| sender.lock().unwrap().send(message).map_err(|_| ()),
            timeout,
        )
        .unwrap();
        (server, receiver)
    }

    fn send(server: &LocalAgentMcpServer, raw: &str) -> String {
        let address = server
            .url_prefix
            .trim_start_matches("http://")
            .trim_end_matches(PATH_PREFIX);
        let mut stream = TcpStream::connect(address).unwrap();
        stream.write_all(raw.as_bytes()).unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        response
    }

    fn post(server: &LocalAgentMcpServer, path: &str, token: &str, body: &str) -> String {
        send(
            server,
            &format!(
                "POST {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            ),
        )
    }

    fn body_of(response: &str) -> Value {
        serde_json::from_str(response.split("\r\n\r\n").nth(1).unwrap()).unwrap()
    }

    #[test]
    fn requests_go_to_the_interface_and_its_answer_comes_back() {
        let (server, receiver) = start(RESPONSE_TIMEOUT);
        let responder = Arc::clone(&server);
        let answered = thread::spawn(move || {
            let message = receiver.recv().unwrap();
            assert_eq!(message.binding, "board-1");
            assert_eq!(message.message["method"], "tools/list");
            let request_id = message.request_id.clone().unwrap();
            assert!(responder.respond(
                &request_id,
                json!({ "jsonrpc": "2.0", "id": 7, "result": { "tools": [] } })
            ));
        });
        let token = server.context.token.clone();
        let response = post(
            &server,
            "/mcp/board-1",
            &token,
            r#"{"jsonrpc":"2.0","id":7,"method":"tools/list"}"#,
        );
        answered.join().unwrap();
        assert!(response.starts_with("HTTP/1.1 200 OK\r\n"));
        assert!(response.contains("Content-Type: application/json\r\n"));
        assert_eq!(body_of(&response)["result"]["tools"], json!([]));
    }

    #[test]
    fn notifications_are_forwarded_without_waiting() {
        let (server, receiver) = start(RESPONSE_TIMEOUT);
        let token = server.context.token.clone();
        let response = post(
            &server,
            "/mcp/board-1",
            &token,
            r#"{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":3}}"#,
        );
        assert!(response.starts_with("HTTP/1.1 202 Accepted\r\n"));
        let message = receiver.recv().unwrap();
        assert_eq!(message.request_id, None);
        assert_eq!(message.message["params"]["requestId"], 3);
    }

    #[test]
    fn an_unanswered_request_ends_with_a_json_rpc_error() {
        let (server, _receiver) = start(Duration::from_millis(50));
        let token = server.context.token.clone();
        let response = post(
            &server,
            "/mcp/board-1",
            &token,
            r#"{"jsonrpc":"2.0","id":"a","method":"tools/call"}"#,
        );
        assert!(response.starts_with("HTTP/1.1 200 OK\r\n"));
        let body = body_of(&response);
        assert_eq!(body["id"], "a");
        assert_eq!(body["error"]["code"], -32603);
        assert!(server.context.pending.lock().unwrap().is_empty());
    }

    #[test]
    fn rejects_requests_without_the_token_from_web_pages_or_to_other_paths() {
        let (server, receiver) = start(RESPONSE_TIMEOUT);
        let token = server.context.token.clone();
        let body = r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;
        assert!(post(&server, "/mcp/board-1", "wrong", body).starts_with("HTTP/1.1 401 "));
        assert!(post(&server, "/other", &token, body).starts_with("HTTP/1.1 404 "));
        assert!(post(&server, "/mcp/../x", &token, body).starts_with("HTTP/1.1 404 "));
        let from_page = send(
            &server,
            &format!(
                "POST /mcp/board-1 HTTP/1.1\r\nOrigin: http://example.com\r\nAuthorization: Bearer {token}\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            ),
        );
        assert!(from_page.starts_with("HTTP/1.1 403 "));
        assert!(receiver.try_recv().is_err());
    }

    #[test]
    fn answers_get_with_method_not_allowed_and_bad_json_with_a_parse_error() {
        let (server, _receiver) = start(RESPONSE_TIMEOUT);
        let token = server.context.token.clone();
        let get = send(
            &server,
            &format!("GET /mcp/board-1 HTTP/1.1\r\nAuthorization: Bearer {token}\r\n\r\n"),
        );
        assert!(get.starts_with("HTTP/1.1 405 "));
        assert!(get.contains("Allow: POST\r\n"));
        let bad = post(&server, "/mcp/board-1", &token, "{not json");
        assert!(bad.starts_with("HTTP/1.1 400 "));
        assert_eq!(body_of(&bad)["error"]["code"], -32700);
        let batch = post(&server, "/mcp/board-1", &token, "[]");
        assert_eq!(body_of(&batch)["error"]["code"], -32600);
    }
}
