pub struct Asset {
    pub bytes: &'static [u8],
    pub content_type: &'static str,
}

const FAVICON: &[u8] = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs>
    <linearGradient id="t" x1="22%" y1="0%" x2="67%" y2="100%">
      <stop stop-color="#00edff"/><stop offset=".23" stop-color="#268dff"/>
      <stop offset=".41" stop-color="#7c42ff"/><stop offset=".57" stop-color="#dc32f3"/>
      <stop offset=".72" stop-color="#ff467b"/><stop offset=".89" stop-color="#ff9313"/><stop offset="1" stop-color="#ffdf25"/>
    </linearGradient>
  </defs>
  <path fill="url(#t)" d="M12 3h52l-9 14H43l-9 26h8L28 61H9l15-39 16-5H4z"/>
</svg>"##;

pub fn get(path: &str) -> Option<Asset> {
    let (bytes, content_type) = match path {
        "/" | "/index.html" => (
            include_bytes!("assets/index.html").as_slice(),
            "text/html; charset=utf-8",
        ),
        "/favicon.ico" | "/favicon.svg" => (FAVICON, "image/svg+xml"),
        "/assets/app.css" => (
            include_bytes!("assets/app.css").as_slice(),
            "text/css; charset=utf-8",
        ),
        "/assets/app.js" => (
            include_bytes!("assets/app.js").as_slice(),
            "text/javascript; charset=utf-8",
        ),
        "/assets/api.js" => (
            include_bytes!("assets/api.js").as_slice(),
            "text/javascript; charset=utf-8",
        ),
        "/assets/dom.js" => (
            include_bytes!("assets/dom.js").as_slice(),
            "text/javascript; charset=utf-8",
        ),
        "/assets/model.js" => (
            include_bytes!("assets/model.js").as_slice(),
            "text/javascript; charset=utf-8",
        ),
        "/assets/router.js" => (
            include_bytes!("assets/router.js").as_slice(),
            "text/javascript; charset=utf-8",
        ),
        "/assets/views/changesets.js" => (
            include_bytes!("assets/views/changesets.js").as_slice(),
            "text/javascript; charset=utf-8",
        ),
        "/assets/views/board.js" => (
            include_bytes!("assets/views/board.js").as_slice(),
            "text/javascript; charset=utf-8",
        ),
        "/assets/views/brief.js" => (
            include_bytes!("assets/views/brief.js").as_slice(),
            "text/javascript; charset=utf-8",
        ),
        "/assets/views/dependencies.js" => (
            include_bytes!("assets/views/dependencies.js").as_slice(),
            "text/javascript; charset=utf-8",
        ),
        "/assets/views/history.js" => (
            include_bytes!("assets/views/history.js").as_slice(),
            "text/javascript; charset=utf-8",
        ),
        "/assets/views/knowledge.js" => (
            include_bytes!("assets/views/knowledge.js").as_slice(),
            "text/javascript; charset=utf-8",
        ),
        "/assets/views/links.js" => (
            include_bytes!("assets/views/links.js").as_slice(),
            "text/javascript; charset=utf-8",
        ),
        "/assets/views/overview.js" => (
            include_bytes!("assets/views/overview.js").as_slice(),
            "text/javascript; charset=utf-8",
        ),
        "/assets/views/projects.js" => (
            include_bytes!("assets/views/projects.js").as_slice(),
            "text/javascript; charset=utf-8",
        ),
        "/assets/views/shared.js" => (
            include_bytes!("assets/views/shared.js").as_slice(),
            "text/javascript; charset=utf-8",
        ),
        "/assets/views/task.js" => (
            include_bytes!("assets/views/task.js").as_slice(),
            "text/javascript; charset=utf-8",
        ),
        "/assets/views/tasks.js" => (
            include_bytes!("assets/views/tasks.js").as_slice(),
            "text/javascript; charset=utf-8",
        ),
        "/assets/views/workflow.js" => (
            include_bytes!("assets/views/workflow.js").as_slice(),
            "text/javascript; charset=utf-8",
        ),
        _ => return None,
    };
    Some(Asset {
        bytes,
        content_type,
    })
}
