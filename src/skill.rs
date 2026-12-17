//! The agent skill embedded in the binary, so installed skills always match
//! the CLI that serves them.

use crate::cli::{PiCommand, SkillAgent, SkillCommand, SkillInstallArgs};
use crate::error::{AppError, ErrorCategory, Result};
use crate::storage;
use directories::BaseDirs;
use serde_json::{Value, json};
use std::fs;
use std::path::PathBuf;

pub const SKILL_MD: &str = include_str!("../skills/tasker/SKILL.md");

pub fn command(command: &SkillCommand) -> Result<Value> {
    match command {
        SkillCommand::Show => Ok(Value::String(SKILL_MD.to_string())),
        SkillCommand::Install(args) => install(args),
    }
}

/// Directory that holds skill folders for an agent: user-level or repository-level.
fn skills_dir(agent: SkillAgent, repo: bool) -> Result<PathBuf> {
    if agent == SkillAgent::Pi && !repo {
        return Ok(pi_agent_dir(None)?.join("skills"));
    }
    let base = if repo {
        let cwd = std::env::current_dir()
            .map_err(|e| AppError::io(e, "cannot determine current directory"))?;
        cwd.ancestors()
            .find(|dir| dir.join(".git").exists())
            .map(PathBuf::from)
            .unwrap_or(cwd)
    } else {
        BaseDirs::new()
            .map(|dirs| dirs.home_dir().to_path_buf())
            .ok_or_else(|| AppError::input("cannot determine the home directory; use --path"))?
    };
    let relative = match agent {
        SkillAgent::Claude => ".claude/skills",
        SkillAgent::Codex => ".agents/skills",
        SkillAgent::Cursor => ".cursor/skills",
        SkillAgent::Pi => ".pi/skills",
    };
    Ok(base.join(relative))
}

fn install(args: &SkillInstallArgs) -> Result<Value> {
    let dir = match &args.path {
        Some(path) => storage::expand_path(path),
        None => skills_dir(args.agent, args.repo)?,
    };
    if args.agent == SkillAgent::Pi {
        let path = dir.join("tasker");
        let files = pi_skill(&path);
        let mut result = write_bundle(&files, args.force, false)?;
        result["path"] = json!(path.join("SKILL.md"));
        return Ok(result);
    }
    let path = dir.join("tasker").join("SKILL.md");
    let existing = fs::read(&path).ok();
    let unchanged = existing.as_deref() == Some(SKILL_MD.as_bytes());
    if existing.is_some() && !unchanged && !args.force {
        return Err(AppError::new(
            "skill_exists",
            format!(
                "{} already exists with different content; pass --force to replace it",
                path.display()
            ),
            ErrorCategory::Conflict,
        )
        .detail("path", path.to_string_lossy().to_string()));
    }
    if !unchanged {
        fs::create_dir_all(path.parent().unwrap_or(&dir))
            .map_err(|e| AppError::io(e, format!("cannot create {}", dir.display())))?;
        storage::atomic_write(&path, SKILL_MD.as_bytes())?;
    }
    Ok(json!({
        "agent": format!("{:?}", args.agent).to_lowercase(),
        "path": path.to_string_lossy(),
        "written": !unchanged,
        "replaced": existing.is_some() && !unchanged,
    }))
}

fn pi_agent_dir(override_path: Option<&str>) -> Result<PathBuf> {
    if let Some(path) = override_path {
        return Ok(storage::expand_path(path));
    }
    if let Ok(path) = std::env::var("PI_CODING_AGENT_DIR")
        && !path.trim().is_empty()
    {
        return Ok(storage::expand_path(&path));
    }
    BaseDirs::new()
        .map(|dirs| dirs.home_dir().join(".pi/agent"))
        .ok_or_else(|| AppError::input("Cannot determine home directory. Use --agent-dir"))
}

fn pi_skill(path: &std::path::Path) -> Vec<(PathBuf, &'static str)> {
    vec![
        (
            path.join("SKILL.md"),
            include_str!("../skills/pi/tasker/SKILL.md"),
        ),
        (
            path.join("scripts/setup.mjs"),
            include_str!("../skills/pi/tasker/scripts/setup.mjs"),
        ),
    ]
}

pub fn pi_command(command: &PiCommand) -> Result<Value> {
    let PiCommand::Install {
        agent_dir,
        extension_only,
        check,
        force,
    } = command;
    let base = pi_agent_dir(agent_dir.as_deref())?;
    let target = base.join("extensions/tasker");
    macro_rules! assets {
        ($($file:literal),+) => {
            vec![$((target.join($file), include_str!(concat!("../pi-tasker/", $file)))),+]
        };
    }
    // Write the entry point last on a fresh install.
    let mut files = assets!(
        "package.json",
        "tasker.ts",
        "checkpoint.ts",
        "commands.ts",
        "context.ts",
        "profile.ts",
        "research.ts",
        "planning.ts",
        "models.ts",
        "scope.ts",
        "session.ts",
        "tool.ts",
        "git.ts",
        "summary.ts",
        "run-tree.ts",
        "widget.ts",
        "index.ts"
    );
    if !*extension_only {
        files.extend(pi_skill(&base.join("skills/tasker")));
        files.push((
            base.join("skills/programmer-researcher/SKILL.md"),
            include_str!("../skills/pi/programmer-researcher/SKILL.md"),
        ));
    }
    let mut result = write_bundle(&files, *force, *check)?;
    result["extension"] = json!(target.join("index.ts"));
    result["version"] = json!(env!("CARGO_PKG_VERSION"));
    result["next"] = json!("Run /reload in Pi, then /tasker help in a trusted project");
    Ok(result)
}

/// Check every conflict before changing an existing installation. Identical
/// files are untouched, including when a standalone setup skill bootstraps Pi.
fn write_bundle(files: &[(PathBuf, &str)], force: bool, check: bool) -> Result<Value> {
    let mut pending = Vec::new();
    let mut replaced = false;
    for (path, content) in files {
        if path.is_symlink() || path.parent().is_some_and(|p| p.is_symlink()) {
            return Err(AppError::input(format!(
                "Refusing linked installation target {}",
                path.display()
            )));
        }
        match fs::read(path) {
            Ok(existing) if existing == content.as_bytes() => continue,
            Ok(_) if !force => {
                return Err(AppError::new(
                    "skill_exists",
                    format!(
                        "{} differs. Review customizations before using --force",
                        path.display()
                    ),
                    ErrorCategory::Conflict,
                ));
            }
            Ok(_) => replaced = true,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => {
                return Err(AppError::io(
                    e,
                    format!("cannot inspect {}", path.display()),
                ));
            }
        }
        pending.push((path, content));
    }
    if check && let Some((path, _)) = pending.first() {
        return Err(AppError::new(
            "pi_file_missing",
            format!("Missing {}. Run tasker pi install.", path.display()),
            ErrorCategory::NotFound,
        ));
    }
    for (path, content) in &pending {
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)
                .map_err(|e| AppError::io(e, format!("cannot create {}", dir.display())))?;
        }
        storage::atomic_write(path, content.as_bytes())?;
    }
    Ok(
        json!({"agent":"pi","written":!pending.is_empty(),"replaced":replaced,"file_count":files.len()}),
    )
}
