// Existing provider associations are used only for quota attribution.
use crate::Channel;

impl Channel {
    pub(super) fn uses_legacy_agents(&self) -> bool {
        !self.explicit_agent_selection && self.agent_types.is_empty()
    }
}

pub(super) const MANUAL_CLIENTS: &[(&str, &str)] = &[
    ("workbuddy", "WorkBuddy"),
    ("codebuddy", "CodeBuddy CN"),
    ("qwen_code", "Qwen Code"),
    ("aider", "Aider"),
    ("cline_vscode", "Cline · VS Code"),
    ("continue_vscode", "Continue"),
    ("zed", "Zed"),
    ("cherry_studio", "Cherry Studio"),
];
