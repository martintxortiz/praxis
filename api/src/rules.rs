//! What is valid. The web client and the device have copies, which a test at the end of this file writes and compares.

use std::fmt;

use serde::{Deserialize, Serialize};

pub const MAX_KEY_LENGTH: usize = 128;
pub const MAX_TEXT_LENGTH: usize = 1024;
pub const MAX_UNIT_LENGTH: usize = 32;
pub const MAX_SYSTEM_LENGTH: usize = 32;
pub const MAX_EVENT_TEXT_LENGTH: usize = 200;
pub const MAX_FRAME_CHARS: usize = 1_000_000;

/// An enum that is a text in JSON and in the database. The database has no enum types, so adding a variant needs no migration.
macro_rules! text_enum {
    ($(#[$about:meta])* $name:ident { $($(#[$note:meta])* $variant:ident = $text:literal,)+ }) => {
        $(#[$about])*
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
        pub enum $name {
            $($(#[$note])* #[serde(rename = $text)] $variant,)+
        }

        impl $name {
            pub const ALL: &[Self] = &[$(Self::$variant,)+];

            pub const fn as_str(self) -> &'static str {
                match self { $(Self::$variant => $text,)+ }
            }

            pub fn parse(text: &str) -> Option<Self> {
                Self::ALL.iter().copied().find(|variant| variant.as_str() == text)
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str(self.as_str())
            }
        }

        /// For reading a column.
        impl TryFrom<String> for $name {
            type Error = String;

            fn try_from(text: String) -> Result<Self, String> {
                Self::parse(&text).ok_or_else(|| format!("{text:?} is not a {}", stringify!($name)))
            }
        }
    };
}

text_enum! {
    NodeType {
        /// The top level of a tree. The API creates it, and users never do.
        Root = "ROOT",
        Group = "GROUP",
        Schematic = "SCHEMATIC",
        Grid = "GRID",
        Table = "TABLE",
        Data = "DATA",
        Command = "COMMAND",
        Virtual = "VIRTUAL",
        Device = "DEVICE",
    }
}

impl NodeType {
    /// Whether nodes of this type have a data type and a key.
    pub const fn is_channel(self) -> bool {
        matches!(self, Self::Data | Self::Command | Self::Virtual)
    }
}

text_enum! {
    /// Each tree has a ROOT node with this name.
    Tree {
        Workspaces = "Workspaces",
        Channels = "Channels",
        Devices = "Devices",
    }
}

impl Tree {
    /// What users may create inside this tree.
    pub const fn allows(self, node_type: NodeType) -> bool {
        match node_type {
            NodeType::Root => false,
            NodeType::Group => true,
            NodeType::Schematic | NodeType::Grid | NodeType::Table => matches!(self, Self::Workspaces),
            NodeType::Data | NodeType::Command | NodeType::Virtual => matches!(self, Self::Channels),
            NodeType::Device => matches!(self, Self::Devices),
        }
    }
}

text_enum! {
    /// What the values of a channel are. Stored as `type` in the content of the channel.
    DataType {
        Float = "float",
        Int = "int",
        Bool = "bool",
        Str = "str",
    }
}

text_enum! {
    /// Which command goes first when several wait for the same device. Stored as `priority` in the content of the command.
    Priority {
        Normal = "normal",
        /// Before the normal ones, but after the one that is running.
        High = "high",
        /// Immediately, beside the one that is running.
        Critical = "critical",
    }
}

text_enum! {
    /// How bad an event is, from the least to the most. Everything above `info` is an alert.
    Level {
        Info = "info",
        Warning = "warning",
        Critical = "critical",
    }
}

/// All variants as a text, for messages to users.
pub fn list<T: fmt::Display>(all: &[T]) -> String {
    all.iter().map(ToString::to_string).collect::<Vec<_>>().join(", ")
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    const NOTE: &str = "Written by the API. Do not edit: change api/src/rules.rs, then run `cargo test write_rules -- --ignored` in api.";

    /// Looks the same in TypeScript and Python.
    fn quoted<T: fmt::Display>(items: impl IntoIterator<Item = T>) -> String {
        let items: Vec<String> = items.into_iter().map(|item| format!("\"{item}\"")).collect();
        format!("[{}]", items.join(", "))
    }

    fn files() -> [(PathBuf, String); 2] {
        let repository = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let trees: String = Tree::ALL
            .iter()
            .map(|tree| {
                let leaves = NodeType::ALL.iter().filter(|node_type| tree.allows(**node_type) && **node_type != NodeType::Group);
                format!("  {tree}: {},\n", quoted(leaves))
            })
            .collect();
        let key = format!("^[A-Za-z0-9_]{{1,{MAX_KEY_LENGTH}}}$");
        let web_client = format!(
            r#"// {NOTE}

/** The types a node can have in each tree, besides ROOT and GROUP. */
export const LEAF_TYPES = {{
{trees}}} as const;

/** What the values of a channel can be, by the names that devices use. */
export const DATA_TYPES = {data_types} as const;

/** Which command goes first when several wait for the same device. Critical ones do not wait at all. */
export const PRIORITIES = {priorities} as const;

/** How bad an event is, from the least to the most. Everything above "info" is an alert. */
export const LEVELS = {levels} as const;

export const CHANNEL_KEY = /{key}/;

/** The longest text that a command or a channel can have as its value. */
export const MAX_TEXT_LENGTH = {MAX_TEXT_LENGTH};
"#,
            data_types = quoted(DataType::ALL),
            priorities = quoted(Priority::ALL),
            levels = quoted(Level::ALL),
        );
        let device = format!(
            r#"# {NOTE}

CHANNEL_KEY = r"{key}"
DEVICE_ID = r"^[1-9][0-9]{{9}}$"
PRIORITIES = {priorities}  # the most urgent first
LEVELS = {levels}  # everything above "info" is an alert
MAX_TEXT_LENGTH = {MAX_TEXT_LENGTH}
MAX_UNIT_LENGTH = {MAX_UNIT_LENGTH}
MAX_SYSTEM_LENGTH = {MAX_SYSTEM_LENGTH}
MAX_EVENT_TEXT_LENGTH = {MAX_EVENT_TEXT_LENGTH}
MAX_FRAME_CHARS = {MAX_FRAME_CHARS}
"#,
            priorities = quoted(Priority::ALL.iter().rev()),
            levels = quoted(Level::ALL),
        );
        [(repository.join("web-client/lib/rules.ts"), web_client), (repository.join("device/src/device/rules.py"), device)]
    }

    #[test]
    fn the_web_client_and_the_device_have_the_rules_of_the_api() {
        for (path, expected) in files() {
            let written = std::fs::read_to_string(&path).unwrap().replace("\r\n", "\n");
            assert_eq!(written, expected, "{} is out of date. {NOTE}", path.display());
        }
    }

    #[test]
    #[ignore = "changes files of the web client and the device"]
    fn write_rules() {
        for (path, content) in files() {
            std::fs::write(path, content).unwrap();
        }
    }
}
