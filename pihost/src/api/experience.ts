import type { IncomingMessage, ServerResponse } from "node:http";
import type { AppContext } from "./server.ts";
import { ExperienceService } from "../domains/tasks/experience.ts";
import { readObject } from "./json-body.ts";

export async function routeExperience(
	req: IncomingMessage,
	res: ServerResponse,
	url: URL,
	ctx: AppContext,
	json: (res: ServerResponse, status: number, value: unknown) => void,
) {
	const task = /^\/api\/tasks\/([1-9][0-9]*)\/experience(\/retry)?$/.exec(
		url.pathname,
	);
	const entry = /^\/api\/experiences\/([1-9][0-9]*)$/.exec(url.pathname);
	if (
		!task &&
		!entry &&
		!["/api/experiences", "/api/experiences/settings"].includes(url.pathname)
	)
		return false;
	const service = ctx.taskEngine?.experience ?? new ExperienceService(ctx.pool);
	try {
		if (task && !task[2] && req.method === "GET") {
			const id = Number(task[1]);
			if (
				!(
					await ctx.pool.query(
						"SELECT 1 FROM tasks WHERE id=$1 AND deleted_at IS NULL",
						[id],
					)
				).rowCount
			) {
				json(res, 404, { error: "任务不存在" });
				return true;
			}
			json(res, 200, await service.taskState(id));
		} else if (task && task[2] && req.method === "POST")
			json(res, 202, await service.retry(Number(task[1])));
		else if (url.pathname === "/api/experiences" && req.method === "GET") {
			const offset = Number(url.searchParams.get("offset") ?? 0),
				state = url.searchParams.get("state") ?? "";
			if (
				!Number.isSafeInteger(offset) ||
				offset < 0 ||
				offset > 100000 ||
				![
					"",
					"candidate",
					"ready",
					"stale",
					"disabled",
					"needs_review",
				].includes(state)
			)
				throw Error("分页或状态无效");
			json(
				res,
				200,
				await service.list(url.searchParams.get("q") ?? "", state, offset),
			);
		} else if (
			url.pathname === "/api/experiences/settings" &&
			req.method === "GET"
		)
			json(res, 200, await service.settings());
		else if (
			url.pathname === "/api/experiences/settings" &&
			req.method === "PUT"
		)
			json(res, 200, await service.configure(await readObject(req, 4096)));
		else if (entry && req.method === "PATCH") {
			const p = await readObject(req, 4096);
			if (typeof p.enabled !== "boolean") throw Error("启用状态无效");
			json(res, 200, await service.setEnabled(Number(entry[1]), p.enabled));
		} else json(res, 405, { error: "method not allowed" });
	} catch (error) {
		json(res, 400, {
			error: error instanceof Error ? error.message : String(error),
		});
	}
	return true;
}
