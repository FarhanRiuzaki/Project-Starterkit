import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import ssh2, { type Connection } from "ssh2";
const { Server, utils } = ssh2;

type Mode = "normal" | "collision" | "identical" | "identicalLostReply" | "loseReply" | "unsupported" | "disconnect";
function frames(receive: (frame: Buffer) => Promise<void>) {
  let pending: Buffer = Buffer.alloc(0);
  let serial = Promise.resolve();
  return (chunk: Buffer) => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 4 && pending.length >= 4 + pending.readUInt32BE()) {
      const end = 4 + pending.readUInt32BE(),
        frame = pending.subarray(0, end);
      pending = pending.subarray(end);
      serial = serial.then(() => receive(frame));
    }
    return serial;
  };
}
/** Real OpenSSH v3 subsystem behind an ephemeral, password-protected loopback SSH listener. */
export async function localSftp() {
  const binary = ["/usr/libexec/sftp-server", "/usr/lib/openssh/sftp-server", "/usr/libexec/openssh/sftp-server"].find(existsSync);
  if (!binary) throw new Error("Install openssh-sftp-server to run the report delivery tests.");
  const directory = await realpath(await mkdtemp(join(tmpdir(), "report-sftp-")));
  const password = randomUUID();
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs1", format: "pem" },
    publicKeyEncoding: { type: "pkcs1", format: "pem" },
  });
  const key = utils.parseKey(privateKey);
  if (key instanceof Error) throw key;
  const fingerprint = "SHA256:" + createHash("sha256").update(key.getPublicSSH()).digest("base64").replace(/=+$/, "");
  const state = {
    mode: "normal" as Mode,
    uploads: 0,
    links: 0,
    acknowledgedClose: false,
    linkedAfterClose: false,
    connections: 0,
    beforeVersionReply: undefined as (() => Promise<void>) | undefined,
    beforeCloseReply: undefined as (() => Promise<void>) | undefined,
  };
  const clients = new Set<Connection>();
  const server = new Server({ hostKeys: [privateKey] }, (client) => {
    state.connections++;
    clients.add(client);
    client
      .on("error", () => undefined)
      .on("close", () => clients.delete(client))
      .on("authentication", (ctx) => {
        if (ctx.method === "password" && ctx.username === "reports" && ctx.password === password) ctx.accept();
        else ctx.reject(["password"]);
      })
      .on("ready", () =>
        client.on("session", (accept) => {
          accept().on("subsystem", (acceptChannel, reject, info) => {
            if (info.name !== "sftp") {
              reject();
              return;
            }
            const channel = acceptChannel();
            if (state.mode === "disconnect") {
              client.end();
              return;
            }
            const child = spawn(binary, ["-e", "-d", directory], { stdio: ["pipe", "pipe", "ignore"] });
            const closing = new Set<number>();
            let publishId: number | undefined;
            channel.on("close", () => child.kill()).on("error", () => child.kill());
            child.on("exit", () => channel.end());
            child.stdin.on("error", () => channel.end());
            channel.on(
              "data",
              frames(async (packet) => {
                const type = packet[4]!,
                  id = packet.length >= 9 ? packet.readUInt32BE(5) : 0;
                if (type === 3 && packet.includes(Buffer.from(".part"))) state.uploads++;
                if (type === 4) closing.add(id);
                if (type === 200 && packet.includes(Buffer.from("hardlink@openssh.com"))) {
                  publishId = id;
                  state.links++;
                  state.linkedAfterClose = state.acknowledgedClose;
                  const start = 13 + packet.readUInt32BE(9),
                    fromEnd = start + 4 + packet.readUInt32BE(start);
                  const from = packet.toString("utf8", start + 4, fromEnd),
                    to = packet.toString("utf8", fromEnd + 4);
                  if (dirname(from) !== directory || dirname(to) !== directory)
                    throw new Error("Fixture publication must stay inside its private directory.");
                  if (state.mode === "collision") await writeFile(to, "foreign", { flag: "wx" });
                  if (state.mode === "identical" || state.mode === "identicalLostReply") await copyFile(from, to);
                }
                child.stdin.write(packet);
              })
            );
            child.stdout.on(
              "data",
              frames(async (packet) => {
                if (packet[4] === 2) await state.beforeVersionReply?.();
                if (packet[4] === 2 && state.mode === "unsupported") {
                  const version = Buffer.from(packet.subarray(0, 9));
                  version.writeUInt32BE(5);
                  channel.write(version);
                  return;
                }
                if (packet[4] === 101) {
                  const id = packet.readUInt32BE(5);
                  if (closing.delete(id) && packet.readUInt32BE(9) === 0) {
                    await state.beforeCloseReply?.();
                    state.acknowledgedClose = true;
                  }
                  if (
                    id === publishId &&
                    (state.mode === "identicalLostReply" || (packet.readUInt32BE(9) === 0 && state.mode === "loseReply"))
                  ) {
                    client.end();
                    return;
                  }
                }
                channel.write(packet);
              })
            );
          });
        })
      );
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Expected a local TCP port.");
  return {
    state,
    input: { name: "Loopback delivery", host: "127.0.0.1", port: addr.port, directory, username: "reports", fingerprint, password },
    read: (filename: string) => readFile(join(directory, filename)),
    close: async () => {
      for (const client of clients) client.end();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(directory, { recursive: true, force: true });
    },
  };
}
