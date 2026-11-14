import { copyFile, lstat, mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { constants } from "node:fs";
import { methodologySkills } from "./methodology.ts";
const root = path.resolve(import.meta.dirname, "../../../builtin-skills");
const names = [
	"api-recon",
	"playwright-cli",
	"gatyusha-web-reverse",
	"gatyusha-vuln-intel",
	...methodologySkills,
];
/** Install missing files only. Operator edits and removed grants survive restarts. */
export async function installSkillFiles(
	source: string,
	destination: string,
): Promise<void> {
	try {
		if ((await lstat(destination)).isSymbolicLink())
			throw new Error("Skill destination is a symlink");
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
	}
	await mkdir(destination, { recursive: true });
	for (const entry of await readdir(source, { withFileTypes: true })) {
		if (entry.isSymbolicLink()) throw new Error("Skill source is a symlink");
		const from = path.join(source, entry.name),
			to = path.join(destination, entry.name);
		if (entry.isDirectory()) await installSkillFiles(from, to);
		else {
			try {
				if ((await lstat(to)).isSymbolicLink())
					throw new Error("Skill destination is a symlink");
			} catch (e) {
				if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
			}
			try {
				await copyFile(from, to, constants.COPYFILE_EXCL);
			} catch (e) {
				if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
			}
		}
	}
}
export async function seedBuiltinSkills(target: string): Promise<string[]> {
	for (const name of names)
		await installSkillFiles(path.join(root, name), path.join(target, name));
	const legal = path.join(path.dirname(target), "licenses/methodology");
	await mkdir(legal, { recursive: true });
	try {
		await copyFile(
			path.join(root, "methodology-LICENSE.txt"),
			path.join(legal, "LICENSE.txt"),
			constants.COPYFILE_EXCL,
		);
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
	}
	return [...names];
}
