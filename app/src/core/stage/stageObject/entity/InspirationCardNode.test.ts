// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/core/Project", () => ({
  Project: class Project {},
  ProjectState: { Saved: 0, Stashed: 1, Unsaved: 2 },
  service: () => () => undefined,
}));
vi.mock("@/core/render/canvas2d/renderer", () => ({ Renderer: { FONT_SIZE: 24 } }));
vi.mock("@/core/service/controlService/shortcutKeysEngine/KeyBindsUI", () => ({ KeyBindsUI: {} }));
vi.mock("@/core/service/feedbackService/SoundService", () => ({ SoundService: { play: {} } }));
vi.mock("@/core/service/Settings", () => ({ Settings: { showDebug: false, viewerMode: false, watch: () => vi.fn() } }));
vi.mock("@/core/stage/stageObject/tools/entityDetailsManager", () => ({ DetailsManager: class DetailsManager {} }));

import { buildAiSidecar } from "@/core/research/AiSidecarBuilder";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { Color, Vector } from "@graphif/data-structures";
import { deserialize, serialize } from "@graphif/serializer";
import { Rectangle } from "@graphif/shapes";
import { InspirationCardNode } from "./InspirationCardNode";

const project = { attachments: new Map<string, Blob>() };

afterEach(() => vi.unstubAllGlobals());

function sample() {
  return new InspirationCardNode(project as never, {
    uuid: "card-1",
    inspirationId: "insp-1",
    kind: "question",
    text: "为什么旋转位置编码外推更好？\n看看长度泛化的实验",
    source: "讲 RoPE 的视频 · 哔哩哔哩 · 12:34",
    tags: ["方法/位置编码", "RoPE"],
    notes: "出处：[讲 RoPE 的视频](https://www.bilibili.com/video/BV1xx411c7mD?t=754)\n\n> 外推时角度会超出训练范围",
    done: false,
    attachmentId: "cover-1",
    coverOf: ".workbench/灵感库附件/链接预览/a.png",
    collisionBox: new CollisionBox([new Rectangle(new Vector(10, 20), new Vector(280, 260))]),
    color: new Color(10, 20, 30, 0.5),
  });
}

describe("InspirationCardNode", () => {
  it("round-trips every stored field and leaves the decoded cover behind", () => {
    const card = sample();
    card.bitmap = { width: 1, height: 1, close: vi.fn() } as unknown as ImageBitmap;

    const serialized = serialize([card]);
    expect(serialized[0]._).toBe("InspirationCardNode");
    expect(serialized[0]).not.toHaveProperty("bitmap");

    const [restored] = deserialize(structuredClone(serialized), project) as InspirationCardNode[];
    expect(restored).toBeInstanceOf(InspirationCardNode);
    expect(restored).toMatchObject({
      uuid: "card-1",
      inspirationId: "insp-1",
      kind: "question",
      text: "为什么旋转位置编码外推更好？\n看看长度泛化的实验",
      source: "讲 RoPE 的视频 · 哔哩哔哩 · 12:34",
      tags: ["方法/位置编码", "RoPE"],
      done: false,
      attachmentId: "cover-1",
      coverOf: ".workbench/灵感库附件/链接预览/a.png",
    });
    expect(restored.bitmap).toBeUndefined();
    expect(restored.color).toEqual(new Color(10, 20, 30, 0.5));
    expect(restored.rectangle.location).toEqual(new Vector(10, 20));
    expect(restored.rectangle.size).toEqual(new Vector(280, 260));
  });

  it("decodes the cover on demand and releases one that finishes after the card was disposed", async () => {
    let finish!: (bitmap: unknown) => void;
    const decode = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    vi.stubGlobal("createImageBitmap", decode);
    const target = { attachments: new Map([["cover-1", new Blob(["cover"])]]) };
    const card = new InspirationCardNode(target as never, { attachmentId: "cover-1" });
    card.ensureCover();
    card.ensureCover();
    expect(decode).toHaveBeenCalledOnce();
    card.dispose();
    const bitmap = { width: 100, height: 200, close: vi.fn() };
    finish(bitmap);
    await Promise.resolve();
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(card.bitmap).toBeUndefined();
  });

  it("moves its box and keeps its size", () => {
    const card = sample();
    card.moveTo(new Vector(-5, 7));
    expect(card.rectangle.location).toEqual(new Vector(-5, 7));
    expect(card.rectangle.size).toEqual(new Vector(280, 260));
    expect(card.geometryCenter).toEqual(new Vector(135, 137));
  });

  it("gives the board's AI text the card's words, its source and links, labelled as an inspiration", () => {
    const { json, markdown } = buildAiSidecar({
      serializedStage: serialize([sample()]),
      workspaceFile: "/r/board.prg",
    });
    expect(json.cards).toHaveLength(1);
    expect(json.cards[0]).toMatchObject({
      type: "InspirationCardNode",
      title: "为什么旋转位置编码外推更好？",
      text: "为什么旋转位置编码外推更好？\n看看长度泛化的实验",
    });
    expect(json.cards[0].notes).toContain("https://www.bilibili.com/video/BV1xx411c7mD?t=754");
    expect(markdown).toContain("灵感");
  });
});
