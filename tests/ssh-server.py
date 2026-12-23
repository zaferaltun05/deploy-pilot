"""A real SSH server for the tests: loopback only, one key, commands run in a local bash. Needs asyncssh."""
import asyncio, logging, os, sys
import asyncssh

work, bash = sys.argv[1], sys.argv[2]
logging.basicConfig(level=logging.INFO, format="%(relativeCreated)d %(message)s")  # shown when a test waits too long

async def feed(process, stdin):
    """Scripts replace their input with /dev/null. On Linux that breaks the pipe, which must not end the connection."""
    try:
        stdin.write(await process.stdin.read())
        await stdin.drain()
        stdin.close()
    except (BrokenPipeError, ConnectionResetError):
        pass

async def handle(process):
    env = dict(os.environ, HOME=process.env.get("HOME", "") or work.replace("\\", "/"), PATH=os.path.join(work, "bin") + os.pathsep + os.environ["PATH"], FAKE=work.replace("\\", "/"))
    child = await asyncio.create_subprocess_exec(bash, "-c", process.command or "exit 1", env=env, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
    await process.redirect(stdout=child.stdout, stderr=child.stderr)
    feeding = asyncio.ensure_future(feed(process, child.stdin))
    code = asyncio.ensure_future(child.wait())
    gone = asyncio.ensure_future(process.channel.wait_closed())
    await asyncio.wait([code, gone], return_when=asyncio.FIRST_COMPLETED)
    if code.done():
        await process.stdout.drain()
        process.exit(code.result())
    else:
        child.kill()
    feeding.cancel()

async def main():
    server = await asyncssh.listen("127.0.0.1", 0, server_host_keys=[os.path.join(work, "host_key")], authorized_client_keys=os.path.join(work, "client_key.pub"), process_factory=handle, encoding=None)
    print(server.sockets[0].getsockname()[1], flush=True)
    await asyncio.get_running_loop().run_in_executor(None, sys.stdin.read)  # ends with the test

asyncio.run(main())
