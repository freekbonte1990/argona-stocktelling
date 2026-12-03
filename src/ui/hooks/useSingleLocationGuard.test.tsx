// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useSingleLocationGuard } from "./useSingleLocationGuard";
import { db } from "../../adapters/storage/db";
import { countingRepository } from "../../application/container";

function assignment(articleId: string, locationId: string) {
  return {
    id: `office-1:${articleId}:${locationId}`,
    officeId: "office-1",
    articleId,
    locationId,
    active: true,
    lastSeenAt: "2026-01-01T00:00:00.000Z",
  };
}

beforeEach(async () => {
  await db.assignments.clear();
});

describe("useSingleLocationGuard", () => {
  it("zet een artikel met twee actieve locaties terug op onbekend en meldt het aantal", async () => {
    await countingRepository.saveArticleLocationAssignments([
      assignment("A1", "loc-1"),
      assignment("A1", "loc-2"),
      assignment("A2", "loc-1"),
    ]);

    const { result } = renderHook(() => useSingleLocationGuard("office-1"));

    await waitFor(() => expect(result.current.resetCount).toBe(1));
    const all = await countingRepository.getArticleLocationAssignments("office-1");
    const active = all.filter((a) => a.active);
    expect(active.map((a) => a.articleId)).toEqual(["A2"]);

    act(() => result.current.dismiss());
    expect(result.current.resetCount).toBe(0);
  });

  it("doet niets als elk artikel hoogstens één locatie heeft", async () => {
    await countingRepository.saveArticleLocationAssignments([assignment("A1", "loc-1"), assignment("A2", "loc-2")]);

    const { result } = renderHook(() => useSingleLocationGuard("office-1"));
    await new Promise((r) => setTimeout(r, 200));

    expect(result.current.resetCount).toBe(0);
    const all = await countingRepository.getArticleLocationAssignments("office-1");
    expect(all.filter((a) => a.active)).toHaveLength(2);
  });
});
