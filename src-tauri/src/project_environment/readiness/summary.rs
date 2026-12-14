//! 工作区概览只聚合已有文件证据，不调用清单、AI、引擎或计划服务。
use super::{ProjectReadiness, RequirementState, Requirements, AI, CONTAINERS, LOCKS, MANIFESTS};
use crate::modules::Selection;
use serde::Serialize;

#[derive(Serialize)]
pub(crate) struct ReadinessReport {
    // 保留原来的声明和文件字段，方便旧调用方继续使用。
    #[serde(flatten)]
    project: ProjectReadiness,
    domains: [Finding; 5],
}

#[derive(Serialize, Debug, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
enum Domain {
    Node,
    Python,
    Dependencies,
    Ai,
    Containers,
}

#[derive(Serialize, Debug, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
enum Status {
    Undeclared,
    Pending,
    Conflict,
    Unknown,
    Skipped,
}

// 全是导航意图。没有执行参数、凭证或可消费的审批 ID。
#[derive(Serialize, Debug, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
enum NextAction {
    None,
    ReviewFiles,
    CheckVersion,
    ReviewDependencies,
    OpenAi,
    OpenContainers,
    EnableModule,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
struct Finding {
    domain: Domain,
    required: String,
    observed: &'static str,
    status: Status,
    evidence: Vec<String>,
    scope: &'static str,
    next_action: NextAction,
}

impl Finding {
    fn with_modules(mut self, enabled: Selection) -> Self {
        let allowed = match self.domain {
            Domain::Node | Domain::Python | Domain::Dependencies => enabled.development,
            Domain::Ai => enabled.ai,
            Domain::Containers => enabled.containers,
        };
        if !allowed {
            self.observed = match self.status {
                Status::Conflict => "项目声明存在冲突，模块已停用",
                Status::Unknown => "部分文件无法确认，模块已停用",
                _ => "模块已停用，未采集本机信息",
            };
            self.status = Status::Skipped;
            self.next_action = if self.evidence.is_empty() {
                NextAction::None
            } else {
                NextAction::EnableModule
            };
        }
        self
    }

    fn runtime(domain: Domain, requirements: &Requirements, markers: Vec<String>) -> Self {
        let mut versions = Vec::new();
        let mut evidence = Vec::new();
        for declaration in &requirements.declarations {
            let file = &declaration.file;
            let entry = if let Some(version) = &declaration.version {
                if !versions.contains(&version.as_str()) {
                    versions.push(version.as_str());
                }
                format!("{file} · {version}")
            } else {
                format!("{file} · 无法解析")
            };
            if !evidence.contains(&entry) {
                evidence.push(entry);
            }
        }
        if evidence.is_empty() {
            evidence = markers;
        }
        let (status, observed, next_action) = match requirements.state {
            RequirementState::Conflict => {
                (Status::Conflict, "版本声明不兼容", NextAction::ReviewFiles)
            }
            RequirementState::Unknown => {
                (Status::Unknown, "部分声明无法解析", NextAction::ReviewFiles)
            }
            RequirementState::Supported => (
                Status::Pending,
                "已解析声明，未核对本机版本",
                NextAction::CheckVersion,
            ),
            RequirementState::Unspecified if !evidence.is_empty() => (
                Status::Pending,
                "发现项目文件，未核对本机版本",
                NextAction::CheckVersion,
            ),
            RequirementState::Unspecified => {
                (Status::Undeclared, "未发现版本声明", NextAction::None)
            }
        };
        let required = if !versions.is_empty() {
            versions.join("、")
        } else if status == Status::Unknown {
            "版本待确认".into()
        } else {
            "未指定版本".into()
        };
        Self {
            domain,
            required,
            observed,
            status,
            evidence,
            scope: "本机工具与项目版本",
            next_action,
        }
    }
}

impl ProjectReadiness {
    fn markers(&self, files: &[&str]) -> Vec<String> {
        self.manifests
            .iter()
            .chain(&self.locks)
            .filter(|file| files.contains(file))
            .map(|file| (*file).into())
            .collect()
    }

    fn files(&self, domain: Domain) -> Finding {
        let (files, required, observed, scope, action) = match domain {
            Domain::Dependencies => (
                [self.manifests.as_slice(), self.locks.as_slice()].concat(),
                if self.locks.is_empty() {
                    "核对项目依赖".to_owned()
                } else {
                    self.locks.join("、")
                },
                if self.locks.is_empty() {
                    "发现清单，未发现支持的锁文件"
                } else {
                    "已找到锁文件，未核对依赖安装状态"
                },
                "项目目录",
                NextAction::ReviewDependencies,
            ),
            Domain::Ai => (
                self.ai.clone(),
                file_kinds(&self.ai),
                "仅识别文件名，未读取内容或凭据",
                "项目与 AI 客户端",
                NextAction::OpenAi,
            ),
            Domain::Containers => (
                self.containers.clone(),
                file_kinds(&self.containers),
                "仅识别文件名，未连接引擎",
                "本机容器引擎",
                NextAction::OpenContainers,
            ),
            _ => unreachable!(),
        };
        let mut evidence = files
            .iter()
            .map(|file| file.to_string())
            .collect::<Vec<_>>();
        for file in self.unknown.iter().filter(|file| match domain {
            Domain::Dependencies => MANIFESTS.contains(file) || LOCKS.contains(file),
            Domain::Ai => AI.contains(file),
            Domain::Containers => CONTAINERS.contains(file),
            _ => false,
        }) {
            evidence.push(format!("{file} · 未确认"));
        }
        let (status, observed, next_action) =
            if domain == Domain::Dependencies && self.lock_conflict {
                (
                    Status::Conflict,
                    "多种 Node 包管理器并存",
                    NextAction::ReviewFiles,
                )
            } else if evidence.len() > files.len() {
                (
                    Status::Unknown,
                    "有链接、非常规文件或不可读路径",
                    NextAction::ReviewFiles,
                )
            } else if evidence.is_empty() {
                (Status::Undeclared, "未发现支持的文件", NextAction::None)
            } else {
                (Status::Pending, observed, action)
            };
        Finding {
            domain,
            required: if evidence.is_empty() {
                "未声明".into()
            } else if files.is_empty() {
                "文件待确认".into()
            } else {
                required
            },
            observed,
            scope,
            status,
            evidence,
            next_action,
        }
    }

    pub(crate) fn summarize(self, enabled: Selection) -> ReadinessReport {
        let domains = [
            Finding::runtime(
                Domain::Node,
                &self.node,
                self.markers(&[
                    "package.json",
                    "package-lock.json",
                    "npm-shrinkwrap.json",
                    "pnpm-lock.yaml",
                    "yarn.lock",
                    "bun.lock",
                    "bun.lockb",
                ]),
            ),
            Finding::runtime(
                Domain::Python,
                &self.python,
                self.markers(&[
                    "pyproject.toml",
                    "requirements.txt",
                    "uv.lock",
                    "poetry.lock",
                    "Pipfile.lock",
                ]),
            ),
            self.files(Domain::Dependencies),
            self.files(Domain::Ai),
            self.files(Domain::Containers),
        ]
        .map(|finding| finding.with_modules(enabled));
        ReadinessReport {
            project: self,
            domains,
        }
    }
}

fn file_kinds(files: &[&str]) -> String {
    let mut kinds = Vec::new();
    for file in files {
        let kind = match *file {
            "AGENTS.md" | "CLAUDE.md" | "GEMINI.md" => "项目指令",
            ".mcp.json" => "MCP 配置",
            ".codex/config.toml" => "Codex 配置",
            ".claude/settings.json" => "Claude Code 配置",
            ".gemini/settings.json" => "Gemini CLI 配置",
            "compose.yaml" | "compose.yml" | "docker-compose.yaml" | "docker-compose.yml" => {
                "Docker Compose"
            }
            ".devcontainer/devcontainer.json" | ".devcontainer.json" => "Dev Container",
            other => other,
        };
        if !kinds.contains(&kind) {
            kinds.push(kind);
        }
    }
    kinds.join("、")
}

#[cfg(test)]
mod tests;
