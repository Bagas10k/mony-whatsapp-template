"""Use Hermes' active Mony provider, but expose no agent tools to WhatsApp."""
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ.get('HERMES_SOURCE', str(Path.home() / '.hermes/hermes-agent')))
import hermes_bootstrap  # Apply Hermes' dependency closure before loading provider modules.


def reply(messages):
    from agent.secret_scope import build_profile_secret_scope, set_secret_scope
    from hermes_constants import get_hermes_home
    from hermes_cli.config import load_config, get_custom_provider_extra_headers
    from hermes_cli.runtime_provider import resolve_runtime_provider
    from openai import OpenAI

    home = get_hermes_home()
    set_secret_scope(build_profile_secret_scope(home), profile_home=str(home))
    model = load_config().get('model', {})
    name = model if isinstance(model, str) else model.get('default')
    if not name:
        raise ValueError('No model configured')
    provider = resolve_runtime_provider(target_model=name)
    if provider.get('api_mode') not in ('chat_completions', 'openai_chat', None):
        raise ValueError('This bridge requires an OpenAI-compatible chat provider')
    with OpenAI(base_url=provider['base_url'], api_key=provider.get('api_key') or 'no-key',
                default_headers=get_custom_provider_extra_headers(provider['base_url']),
                max_retries=0, timeout=45) as client:
        result = client.chat.completions.create(model=name, messages=messages)
    text = result.choices[0].message.content
    if not isinstance(text, str) or not text.strip():
        raise ValueError('Empty model answer')
    return text.strip()


if __name__ == '__main__':
    try:
        print(json.dumps({'answer': reply(json.load(sys.stdin))}))
    except Exception as exc:
        print(json.dumps({'error': type(exc).__name__, 'status': getattr(exc, 'status_code', None)}))
        sys.exit(1)
