use super::{err, Asset, Client, Data, Result};
use crate::{config, error::AppError, strict_json::UniqueJsonValue};
use serde_json::{json, Value};
use toml_edit::{value, Array, DocumentMut, Table};

pub(super) fn destination(asset: &Asset, client: Client) -> String {
    use Client::*;
    match (&asset.data, client) {
        (Data::Skill { .. }, c) => {
            let dir = match c {
                Codex => ".agents",
                Claude => ".claude",
                Gemini => ".gemini",
            };
            format!("{dir}/skills/{}/SKILL.md", asset.name)
        }
        (Data::Prompt { .. }, Codex) => "AGENTS.md".into(),
        (Data::Prompt { .. }, Claude) => "CLAUDE.md".into(),
        (Data::Prompt { .. }, Gemini) => "GEMINI.md".into(),
        (_, Codex) => ".codex/config.toml".into(),
        (_, Claude) => ".mcp.json".into(),
        (_, Gemini) => ".gemini/settings.json".into(),
    }
}

fn mcp(data: &Data, client: Client) -> Value {
    match data {
        Data::Http { url } => match client {
            Client::Codex => json!({"url":url}),
            Client::Claude => json!({"type":"http", "url":url}),
            Client::Gemini => json!({"httpUrl":url}),
        },
        Data::Stdio { command, args } => {
            let mut server = json!({"command":command, "args":args});
            if client == Client::Claude {
                server["type"] = json!("stdio");
            }
            server
        }
        _ => unreachable!("only MCP entries have a transport"),
    }
}

fn codex_table(data: &Data) -> Table {
    let mut table = Table::new();
    match data {
        Data::Http { url } => table["url"] = value(url.as_str()),
        Data::Stdio { command, args } => {
            table["command"] = value(command.as_str());
            let mut values = Array::new();
            for arg in args {
                values.push(arg.as_str());
            }
            table["args"] = value(values);
        }
        _ => unreachable!(),
    }
    table
}

/// Previews contain only the selected entry. Don't send the surrounding config or credentials to the webview.
pub(super) fn snippet(asset: &Asset, client: Client) -> String {
    match &asset.data {
        Data::Skill { description, body } => format!(
            "---\nname: {}\ndescription: {}\n---\n\n{}\n",
            asset.name,
            json!(description),
            body.trim_end()
        ),
        Data::Prompt { body } => format!(
            "<!-- zenv:prompt {0} -->\n{1}\n<!-- /zenv:prompt {0} -->",
            asset.name,
            body.trim_end()
        ),
        data if client == Client::Codex => {
            format!("[mcp_servers.{}]\n{}", asset.name, codex_table(data))
        }
        data => {
            serde_json::to_string_pretty(&json!({"mcpServers": {(&asset.name): mcp(data,client)}}))
                .unwrap()
        }
    }
}

fn conflict<T>() -> Result<T> {
    err("发现同名外部配置或手动修改，已停止覆盖。请检查文件或使用其他标识")
}

fn invalid_json() -> AppError {
    AppError::Other("配置必须是无重复键的标准 JSON 对象，已保留原文件".into())
}
fn invalid_toml() -> AppError {
    AppError::Other("无法解析 Codex TOML，已保留原文件".into())
}

pub(super) fn parse_json(text: &str) -> Result<Value> {
    let root = serde_json::from_str::<UniqueJsonValue>(text)
        .map_err(|_| invalid_json())?
        .0;
    if !root.is_object() || root.get("mcpServers").is_some_and(|v| !v.is_object()) {
        return Err(invalid_json());
    }
    Ok(root)
}

fn update_mcp(
    contents: Option<&str>,
    name: &str,
    client: Client,
    before: Option<&Asset>,
    after: Option<&Asset>,
) -> Result<Option<String>> {
    let mut root = if client == Client::Codex {
        let doc: toml::Table =
            toml::from_str(contents.unwrap_or("")).map_err(|_| invalid_toml())?;
        serde_json::to_value(doc).map_err(|_| invalid_toml())?
    } else {
        parse_json(contents.unwrap_or("{}"))?
    };
    let key = if client == Client::Codex {
        "mcp_servers"
    } else {
        "mcpServers"
    };
    if root.get(key).is_some_and(|s| !s.is_object()) {
        return err("MCP 配置区格式错误");
    }
    let current = root.get(key).and_then(|section| section.get(name));
    if current.is_some() && current != before.map(|a| mcp(&a.data, client)).as_ref() {
        return conflict();
    }
    if current == after.map(|a| mcp(&a.data, client)).as_ref() {
        return Ok(contents.map(str::to_owned));
    }
    if client == Client::Codex {
        let mut doc = contents
            .unwrap_or("")
            .parse::<DocumentMut>()
            .map_err(|_| invalid_toml())?;
        if doc.get(key).is_some_and(|item| item.is_inline_table()) {
            return err("请先将内联 mcp_servers 改为标准 TOML 表");
        }
        let section = config::table(&mut doc, key)?;
        if let Some(asset) = after {
            section.insert(name, toml_edit::Item::Table(codex_table(&asset.data)));
        } else {
            section.remove(name);
        }
        let text = doc.to_string();
        text.parse::<DocumentMut>().map_err(|_| invalid_toml())?;
        return Ok(Some(text));
    }
    let section = root
        .as_object_mut()
        .unwrap()
        .entry(key)
        .or_insert_with(|| json!({}));
    if let Some(asset) = after {
        section[name] = mcp(&asset.data, client);
    } else {
        section.as_object_mut().unwrap().remove(name);
    }
    let mut text = serde_json::to_string_pretty(&root).map_err(|_| invalid_json())?;
    text.push('\n');
    Ok(Some(text))
}

fn update_prompt(
    contents: Option<&str>,
    name: &str,
    old: Option<String>,
    next: Option<String>,
) -> Result<Option<String>> {
    let text = contents.unwrap_or("");
    let start = format!("<!-- zenv:prompt {name} -->");
    let end = format!("<!-- /zenv:prompt {name} -->");
    let eol = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let mut output = text.to_owned();
    let block = next.map(|s| s.replace('\n', eol));
    match (text.find(&start), text.find(&end)) {
        (Some(left), Some(right))
            if right > left
                && text.matches(&start).count() == 1
                && text.matches(&end).count() == 1 =>
        {
            let stop = right + end.len();
            if old.as_deref() != Some(&text[left..stop].replace("\r\n", "\n")) {
                return conflict();
            }
            if let Some(block) = block {
                output.replace_range(left..stop, &block);
            } else {
                let len = if text[stop..].starts_with(eol) {
                    eol.len()
                } else {
                    0
                };
                output.replace_range(left..stop + len, "");
            }
        }
        (None, None) => {
            let Some(block) = block else {
                return Ok(contents.map(str::to_owned));
            };
            if !text.is_empty() && !text.ends_with('\n') {
                output.push_str(eol)
            }
            output.push_str(&block);
            output.push_str(eol);
        }
        _ => return conflict(),
    }
    Ok((!output.is_empty()).then_some(output))
}

pub(super) fn render(
    asset: &Asset,
    client: Client,
    contents: Option<&str>,
    before: Option<&Asset>,
    after: Option<&Asset>,
) -> Result<Option<String>> {
    let old = before.map(|a| snippet(a, client));
    let next = after.map(|a| snippet(a, client));
    match asset.data {
        Data::Skill { .. } => {
            if contents.is_some() && contents != old.as_deref() {
                return conflict();
            }
            Ok(next)
        }
        Data::Prompt { .. } => update_prompt(contents, &asset.name, old, next),
        _ => update_mcp(contents, &asset.name, client, before, after),
    }
}
