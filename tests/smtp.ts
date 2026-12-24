import { createServer, type Socket } from "node:net";

/** A mail server just real enough to accept a message and remember it. `answer` can refuse a command, or say it wants a login. */
export async function startSmtp(host = "127.0.0.1", answer: (line: string) => string | undefined = () => undefined) {
  const received: Array<{ to: string[]; data: string }> = [];
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket.on("close", () => sockets.delete(socket)).on("error", () => {}));
    let to: string[] = [];
    let data: string | null = null;
    let buffer = "";
    socket.setEncoding("utf8").write("220 test ESMTP\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk;
      for (let end; (end = buffer.indexOf("\r\n")) >= 0; buffer = buffer.slice(end + 2)) {
        const line = buffer.slice(0, end);
        if (data !== null) {
          if (line === "." && answer(line)) {
            data = null;
            socket.write(`${answer(line)}\r\n`);
          } else if (line === ".") {
            received.push({ to, data });
            [to, data] = [[], null];
            socket.write("250 OK\r\n");
          } else data += `${line}\n`;
        } else if (answer(line)) socket.write(`${answer(line)}\r\n`);
        else if (/^DATA/i.test(line)) {
          data = "";
          socket.write("354 go on\r\n");
        } else if (/^QUIT/i.test(line)) socket.end("221 bye\r\n");
        else {
          if (/^RCPT/i.test(line)) to.push(line.replace(/^RCPT TO:\s*<(.*)>.*$/i, "$1"));
          socket.write("250 OK\r\n");
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  const { port } = server.address() as { port: number };
  return {
    url: `smtp://${host}:${port}`,
    received,
    stop: () => {
      for (const s of sockets) s.destroy();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
