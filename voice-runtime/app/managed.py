"""Internal worker process: native SDK lifecycle, parent-owned stdin shutdown.

No alternate inference/session loop. The backend supervisor starts this module;
its public SDK health endpoint stays loopback-only and is ready after registration.
"""

import asyncio
import logging
import signal
import sys
import threading
from contextlib import suppress

from app.main import create_server


async def main():
    server = create_server()
    loop = asyncio.get_running_loop()
    stopping = asyncio.Event()

    def stop(*_args):
        loop.call_soon_threadsafe(stopping.set)

    def control():
        # EOF also cleans up if the Node parent crashes. No non-daemon executor
        # thread can keep Python alive waiting for another stdin line.
        for line in sys.stdin:
            if line.strip() == "shutdown":
                break
        with suppress(RuntimeError):
            stop()

    threading.Thread(target=control, daemon=True).start()
    for name in (signal.SIGINT, signal.SIGTERM):
        signal.signal(name, stop)
    worker = asyncio.create_task(server.run(devmode=True))
    requested = asyncio.create_task(stopping.wait())
    try:
        await asyncio.wait({worker, requested}, return_when=asyncio.FIRST_COMPLETED)
        if worker.done():
            await worker
    finally:
        requested.cancel()
        # Drain first; native aclose then shuts down active jobs/resources.
        with suppress(Exception):
            await server.drain(timeout=30)
        with suppress(Exception):
            await server.aclose()
        await asyncio.gather(worker, requested, return_exceptions=True)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
