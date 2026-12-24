import {spawn} from "node:child_process";
import {once} from "node:events";
import {existsSync} from "node:fs";

export async function withServer(run: (base: string) => Promise<void>) {
  if (!existsSync("dist/index.html")) throw new Error("Run npm run build first.");
  const child = spawn(process.execPath, ["--import","tsx","server.ts"], {
    env: {...process.env, PORT:"0", HOST:"127.0.0.1", NODE_ENV:"production"},
    stdio: ["ignore","pipe","inherit"], windowsHide:true
  });
  try {
    const port = await new Promise<string>((resolve,reject) => {
      const timer = setTimeout(() => reject(Error("Server startup timeout")),15000);
      child.once("exit",()=>{clearTimeout(timer); reject(Error("Server stopped"));});
      child.stdout.on("data",data=>{
        const match = String(data).match(/localhost:(\d+)/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
    });
    await run("http://127.0.0.1:"+port);
  } finally {
    if (child.exitCode === null) {
      const done = once(child,"exit");
      child.kill();
      await done;
    }
  }
}
