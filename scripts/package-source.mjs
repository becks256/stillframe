import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";

const files = [
  ".env.example",
  ".gitattributes",
  ".gitignore",
  "eslint.config.js",
  "package.json",
  "package-lock.json",
  "PLAN.md",
  "README.md",
  "tsconfig.json",
  "tsconfig.server.json",
  "tsconfig.web.json",
  "vite.config.ts",
];
const directories = ["web", "shared", "server", "scripts", "tests", "deploy"];
const excluded = new Set(["__pycache__", "node_modules", "dist", "data"]);

function include(path) {
  const name = basename(path);
  return !name.startsWith(".") && !name.endsWith(".log") && !excluded.has(name);
}

// Stage the same top-level folder with both Windows tar and GNU tar.
const archive = "stillframe-source.tar.gz";
const output = resolve("dist", archive);
mkdirSync("dist", { recursive: true });
const staging = mkdtempSync("dist/package-");
try {
  const root = join(staging, "photoframe");
  mkdirSync(root);
  for (const file of files) copyFileSync(file, join(root, file));
  for (const dir of directories)
    cpSync(dir, join(root, dir), { recursive: true, filter: include });

  execFileSync("tar", ["-czf", archive, "photoframe"], {
    cwd: staging,
    stdio: "inherit",
  });
  renameSync(join(staging, archive), output);
  console.log("Created", output);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
