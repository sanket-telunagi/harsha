"""AI assistant subsystem providing streaming generative UI, LLM providers, and conversation management:

- providers: Model, ToolCall, Message, TurnSinks, and provider registries
- service: AIService orchestration, context building, and tool calling
- routes: Litestar HTTP controller route handlers and SSE streaming
"""

from server.ai.providers import PROVIDERS, Message, Model, ToolCall, TurnSinks
from server.ai.routes import ai_handlers
from server.ai.service import AIService
from server.ai.vault import AIKeyVault

__all__ = [
    "AIKeyVault",
    "AIService",
    "Message",
    "Model",
    "PROVIDERS",
    "ToolCall",
    "TurnSinks",
    "ai_handlers",
]
