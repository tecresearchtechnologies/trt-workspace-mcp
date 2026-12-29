import { promises as fs } from "node:fs";
import path from "node:path";
import type { Config } from "./config.js";

export interface FileEntry {
  name: string;
  type: "file" | "directory" | "symlink" | "other";
}

export interface SearchResult {
  matches: Array<{ path: string; line: number; text: string }>;
  filesScanned: number;
  skippedLargeFiles: string[];
  truncated: boolean;
}

const maxSearchBytes = 32 * 1024 * 1024;

async function filesystemOperation<T>(operation: () => Promise<T>, message: string): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw new Error(message, { cause: error });
  }
}

function inside(root: string, target: string): boolean {
  return target === root || target.startsWith(root + path.sep);
}

export class WorkspaceFilesystem {
  constructor(private readonly config: Config) {}

  private async canonicalRoots(): Promise<string[]> {
    return Promise.all(this.config.workspaceRoots.map(async (root) => {
      try {
        return await fs.realpath(root);
      } catch {
        throw new Error("A configured workspace root does not exist or cannot be accessed");
      }
    }));
  }

  async resolve(input: string, allowMissing = false): Promise<string> {
    if (!input || input.includes("\0")) throw new Error("Invalid filesystem path");
    const roots = await this.canonicalRoots();
    const candidates = path.isAbsolute(input)
      ? [path.resolve(input)]
      : roots.map((root) => path.resolve(root, input));
    for (const candidate of candidates) {
      const root = roots.find((allowed) => inside(allowed, candidate));
      if (!root) continue;
      let canonical: string;
      try {
        canonical = await fs.realpath(candidate);
      } catch {
        if (!allowMissing) throw new Error("Path does not exist or cannot be accessed");
        let candidateInfo;
        try {
          candidateInfo = await fs.lstat(candidate);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("Path cannot be accessed", { cause: error });
        }
        if (candidateInfo?.isSymbolicLink()) throw new Error("Dangling symbolic links are not valid write destinations");
        let ancestor = path.dirname(candidate);
        while (inside(root, ancestor)) {
          let canonicalAncestor: string;
          try {
            canonicalAncestor = await fs.realpath(ancestor);
          } catch {
            let ancestorInfo;
            try {
              ancestorInfo = await fs.lstat(ancestor);
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("Path cannot be accessed", { cause: error });
            }
            if (ancestorInfo?.isSymbolicLink()) throw new Error("A symbolic link in the destination path is dangling or inaccessible");
            if (ancestor === root) break;
            ancestor = path.dirname(ancestor);
            continue;
          }
          if (!inside(root, canonicalAncestor)) throw new Error("Path resolves outside the configured workspaces");
          return candidate;
        }
        continue;
      }
      if (!inside(root, canonical)) throw new Error("Path resolves outside the configured workspaces");
      return canonical;
    }
    throw new Error("Path is outside configured workspace roots");
  }

  private async assertWriteAllowed(target: string): Promise<void> {
    await this.assertRootAllowed(target, this.config.workspaceWriteRoots, "Writes");
  }

  private async assertRootAllowed(target: string, allowedRoots: string[], capability: string): Promise<void> {
    const canonicalTarget = await this.resolve(target, true);
    const roots = await Promise.all(allowedRoots.map(async (root) => {
      try {
        return await fs.realpath(root);
      } catch {
        throw new Error(`A configured workspace ${capability.toLowerCase()} root does not exist or cannot be accessed`);
      }
    }));
    if (!roots.some((root) => inside(root, canonicalTarget))) {
      throw new Error(capability === "Writes"
        ? "Writes are not authorized for this workspace root"
        : "Deletion is not authorized for this workspace root");
    }
  }

  private async resolveWithoutSymlinks(input: string): Promise<string> {
    if (!input || input.includes("\0")) throw new Error("Invalid filesystem path");
    const roots = await this.canonicalRoots();
    const candidates = path.isAbsolute(input)
      ? [path.resolve(input)]
      : roots.map((root) => path.resolve(root, input));
    for (const candidate of candidates) {
      const root = roots.find((allowed) => inside(allowed, candidate));
      if (!root) continue;
      let current = root;
      const relative = path.relative(root, candidate);
      for (const part of relative ? relative.split(path.sep) : []) {
        current = path.join(current, part);
        let info;
        try {
          info = await fs.lstat(current);
        } catch {
          throw new Error("Path does not exist or cannot be accessed");
        }
        if (info.isSymbolicLink()) throw new Error("Deleting symlinks or paths containing symlinks is not permitted");
      }
      const canonical = await fs.realpath(candidate);
      if (!inside(root, canonical)) throw new Error("Path resolves outside the configured workspaces");
      return candidate;
    }
    throw new Error("Path is outside configured workspace roots");
  }

  async list(input: string): Promise<FileEntry[]> {
    const directory = await this.resolve(input);
    const entries = await filesystemOperation(() => fs.readdir(directory, { withFileTypes: true }), "Unable to list the configured workspace directory");
    return entries.map((entry) => ({
      name: entry.name,
      type: entry.isFile() ? "file" : entry.isDirectory() ? "directory" : entry.isSymbolicLink() ? "symlink" : "other",
    }));
  }

  async read(input: string): Promise<string> {
    const file = await this.resolve(input);
    const stat = await filesystemOperation(() => fs.stat(file), "Unable to inspect the configured workspace file");
    if (!stat.isFile() || stat.size > this.config.maxFileBytes) throw new Error("File is not regular or exceeds the configured size limit");
    return filesystemOperation(() => fs.readFile(file, "utf8"), "Unable to read the configured workspace file");
  }

  async write(input: string, content: string): Promise<number> {
    const file = await this.resolve(input, true);
    await this.assertWriteAllowed(file);
    const bytes = Buffer.byteLength(content);
    if (bytes > this.config.maxFileBytes) throw new Error("Content exceeds the configured file size limit");
    const parent = await this.resolve(path.dirname(file), true);
    await filesystemOperation(() => fs.mkdir(parent, { recursive: true }), "Unable to create the workspace destination directory");
    const checkedFile = await this.resolve(file, true);
    await filesystemOperation(() => fs.writeFile(checkedFile, content, { encoding: "utf8", flag: "w" }), "Unable to write the configured workspace file");
    return bytes;
  }

  async createDirectory(input: string): Promise<void> {
    const target = await this.resolve(input, true);
    await this.assertWriteAllowed(target);
    await filesystemOperation(() => fs.mkdir(target, { recursive: true }), "Unable to create the configured workspace directory");
    await this.resolve(target);
  }

  async move(source: string, destination: string): Promise<void> {
    const from = await this.resolve(source);
    const to = await this.resolve(destination, true);
    await this.assertWriteAllowed(from);
    await this.assertWriteAllowed(to);
    try {
      await fs.lstat(to);
      throw new Error("Destination already exists; refusing to overwrite");
    } catch (error) {
      if (error instanceof Error && error.message === "Destination already exists; refusing to overwrite") throw error;
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("Unable to inspect the workspace destination", { cause: error });
    }
    await this.resolve(path.dirname(to));
    await filesystemOperation(() => fs.rename(from, to), "Unable to move the workspace item");
  }

  async delete(input: string): Promise<void> {
    const target = await this.resolveWithoutSymlinks(input);
    await this.assertRootAllowed(target, this.config.workspaceDeleteRoots, "Deletion");
    const info = await fs.lstat(target);
    if (!info.isFile()) throw new Error("Deletion is limited to regular files; directories and special files are not removed");
    await filesystemOperation(() => fs.unlink(target), "Unable to delete the configured workspace file");
  }

  async search(input: string, query: string, maxResults: number): Promise<SearchResult> {
    const root = await this.resolve(input);
    const result: SearchResult = { matches: [], filesScanned: 0, skippedLargeFiles: [], truncated: false };
    let bytesScanned = 0;
    const walk = async (directory: string): Promise<void> => {
      for (const entry of await filesystemOperation(() => fs.readdir(directory, { withFileTypes: true }), "Unable to search the configured workspace")) {
        if (result.matches.length >= maxResults || result.truncated) {
          result.truncated = true;
          return;
        }
        const target = path.join(directory, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) await walk(target);
        else if (entry.isFile()) {
          const relative = path.relative(root, target) || entry.name;
          const stat = await filesystemOperation(() => fs.stat(target), "Unable to inspect a workspace search result");
          if (stat.size > this.config.maxFileBytes) {
            result.skippedLargeFiles.push(relative);
            continue;
          }
          if (bytesScanned + stat.size > maxSearchBytes) {
            result.truncated = true;
            return;
          }
          const content = await filesystemOperation(() => fs.readFile(target, "utf8"), "Unable to read a workspace search result");
          bytesScanned += stat.size;
          result.filesScanned++;
          const lines = content.split(/\r?\n/);
          for (let index = 0; index < lines.length; index++) {
            if (lines[index]!.includes(query)) {
              result.matches.push({ path: relative, line: index + 1, text: lines[index]! });
              if (result.matches.length >= maxResults) {
                result.truncated = true;
                return;
              }
            }
          }
        }
      }
    };
    await walk(root);
    return result;
  }

  async metadata(input: string): Promise<Record<string, string | number | boolean>> {
    const target = await this.resolve(input);
    const stat = await filesystemOperation(() => fs.stat(target), "Unable to inspect the configured workspace item");
    return {
      path: input,
      size: stat.size,
      isFile: stat.isFile(),
      isDirectory: stat.isDirectory(),
      created: stat.birthtime.toISOString(),
      modified: stat.mtime.toISOString(),
      mode: stat.mode & 0o777,
    };
  }

  async edit(input: string, oldText: string, newText: string): Promise<number> {
    const current = await this.read(input);
    if (!oldText) throw new Error("Replacement text must not be empty");
    const occurrences = current.split(oldText).length - 1;
    if (occurrences !== 1) throw new Error(`Expected exactly one match, found ${occurrences}`);
    await this.write(input, current.replace(oldText, newText));
    return occurrences;
  }
}
