import json, os, sys

if os.environ.get("SLOW") and "gct.library.helper" in " ".join(sys.orig_argv):
    import asyncio
    import threading

    def install():
        import claude_agent_sdk as sdk
        from gct.providers import claude, standin

        plain = standin.StandInGeneration.generate
        tries = {"n": 0}

        class Slow(claude.ClaudeGeneration):
            def __init__(self, inner):
                super().__init__(model="standin", time_limit=float(os.environ.get("SLOW_LIMIT", "120")))
                self.inner = inner

        def query_for(inner, messages):
            async def stream():
                scripts = json.loads(os.environ["SLOW"])
                script = scripts[min(tries["n"], len(scripts) - 1)]
                tries["n"] += 1
                yield sdk.SystemMessage(subtype="init", data={})
                for wait, kind in script:
                    await asyncio.sleep(wait)
                    if kind in ("busy", "unreached"):
                        yield sdk.SystemMessage(subtype="api_retry", data={"error_status": 529 if kind == "busy" else None})
                    elif kind == "end":
                        text = plain(inner, messages)
                        yield sdk.ResultMessage(subtype="success", duration_ms=1, duration_api_ms=1, is_error=False, num_turns=1, session_id="s", result=text)
                        return
                    elif hasattr(claude, "_SIGNS"):
                        yield sdk.StreamEvent(uuid="u", session_id="s", event={"type": "content_block_delta", "delta": {"type": kind}})
            return stream()

        def generate(self, messages):
            slow = self.__dict__.setdefault("_slow", Slow(self))
            sdk.query = lambda *, prompt, options: query_for(self, messages)
            return slow.generate(messages)

        standin.StandInGeneration.generate = generate
        standin.StandInGeneration.tell = lambda self, how: self.__dict__.setdefault("_slow", Slow(self)).tell(how)
        standin.StandInGeneration.stop = lambda self: self.__dict__.setdefault("_slow", Slow(self)).stop()

    install()
