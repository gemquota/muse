"""Gang wake receiver.

The receiver accepts authenticated wake signals, durably deduplicates them,
retrieves the referenced task, and dispatches it through an explicit executor
adapter. Acceptance is never treated as task completion.
"""

from .receiver import (
    CommandExecutor,
    FileReporter,
    FileTaskSource,
    GitHubTaskSource,
    InboxExecutor,
    NullExecutor,
    ReceiverConfig,
    ReceiverService,
    Store,
    TaskDocument,
    WakeEvent,
    WebhookReporter,
    create_server,
    main,
    muse_report_payload,
    validate_wake_payload,
)

__all__ = [
    "CommandExecutor",
    "FileReporter",
    "FileTaskSource",
    "GitHubTaskSource",
    "InboxExecutor",
    "NullExecutor",
    "ReceiverConfig",
    "ReceiverService",
    "Store",
    "TaskDocument",
    "WakeEvent",
    "WebhookReporter",
    "create_server",
    "main",
    "muse_report_payload",
    "validate_wake_payload",
]
