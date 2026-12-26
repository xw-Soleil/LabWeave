import { Project } from "@/core/Project";
import { ConnectableEntity } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import type { ResizeAble } from "@/core/stage/stageObject/abstract/StageObjectInterface";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { Color, Vector } from "@graphif/data-structures";
import { id, passExtraAtArg1, passObject, serializable } from "@graphif/serializer";
import { Rectangle } from "@graphif/shapes";
import type { Value } from "platejs";

/**
 * 灵感卡片：从灵感库拖到白板上的那张卡。画成和灵感库里一样的卡片（封面、种类、文字、出处、标签），
 * 点一下在旁边打开灵感库里那张卡的详情。
 * 卡片上的字是发上来时（以及之后灵感库里改了时）抄的一份，白板拿到别的电脑、灵感库里删了这张卡，也照样能看。
 */
@passExtraAtArg1
@passObject
export class InspirationCardNode extends ConnectableEntity implements ResizeAble {
  @id
  @serializable
  uuid: string;
  /** 灵感库里那张卡的 id */
  @serializable
  inspirationId: string;
  /** idea、question、todo */
  @serializable
  kind: string;
  @serializable
  text: string;
  /** 出处写成一行：「YouTube · Study With Me · 1:30」；没有出处是 "" */
  @serializable
  source: string;
  @serializable
  tags: string[];
  /** 出处、原文、标签、相关链接写成的 Markdown：白板的 AI 文字版和搜索用，灵感库里找不到这张卡时详情里也显示它 */
  @serializable
  notes: string;
  /** 待办勾掉了 */
  @serializable
  done: boolean;
  /** 封面缩略图附件 id，没有封面是 ""。字段名必须是 attachmentId，附件窗口的「清理未使用」靠它识别引用 */
  @serializable
  attachmentId: string;
  /** 封面是拿哪张图做的（项目里的相对路径）；灵感库里换了图才重做 */
  @serializable
  coverOf: string;
  @serializable
  color: Color;
  @serializable
  public collisionBox: CollisionBox;

  static readonly width = 280;
  static readonly height = 260;
  /** 最小能拖到多小 */
  private static readonly minSize = new Vector(160, 110);

  isHiddenBySectionCollapse: boolean = false;

  /** 运行时：封面附件解码出来的位图，不序列化 */
  bitmap: ImageBitmap | undefined;
  private bitmapAttachmentId: string | null = null;

  get geometryCenter(): Vector {
    return this.collisionBox.getRectangle().center;
  }

  get rectangle(): Rectangle {
    return this.collisionBox.shapes[0] as Rectangle;
  }

  move(delta: Vector): void {
    this.moveTo(this.rectangle.location.add(delta));
    this.updateOtherEntityLocationByMove();
  }

  moveTo(location: Vector): void {
    const rectangle = this.rectangle.clone();
    rectangle.location = location.clone();
    this.collisionBox.shapes[0] = rectangle;
    this.updateFatherSectionByMove();
  }

  get keepsRatio(): boolean {
    return false;
  }

  resizeTo(size: Vector): void {
    const { minSize } = InspirationCardNode;
    this.collisionBox.shapes[0] = new Rectangle(
      this.rectangle.location.clone(),
      new Vector(Math.max(minSize.x, size.x), Math.max(minSize.y, size.y)),
    );
    this.updateFatherSectionByMove();
  }

  /** 渲染时调用：封面附件按需解码。粘贴、撤销会换 attachmentId 或重建实例，所以不在构造时做 */
  ensureCover(): void {
    if (this.bitmapAttachmentId === this.attachmentId) return;
    const attachmentId = this.attachmentId;
    this.bitmapAttachmentId = attachmentId;
    const blob = this.project.attachments.get(attachmentId);
    if (!blob || typeof createImageBitmap === "undefined") {
      this.bitmap?.close();
      this.bitmap = undefined;
      return;
    }
    createImageBitmap(blob).then(
      (bitmap) => {
        if (this.bitmapAttachmentId !== attachmentId) {
          bitmap.close();
          return;
        }
        this.bitmap?.close();
        this.bitmap = bitmap;
      },
      (error) => window.dispatchEvent(new ErrorEvent("error", { error })),
    );
  }

  dispose(): void {
    this.bitmap?.close();
    this.bitmap = undefined;
    this.bitmapAttachmentId = null;
  }

  constructor(
    protected readonly project: Project,
    {
      uuid = crypto.randomUUID() as string,
      details = [] as Value,
      inspirationId = "",
      kind = "idea",
      text = "",
      source = "",
      tags = [] as string[],
      notes = "",
      done = false,
      attachmentId = "",
      coverOf = "",
      collisionBox = new CollisionBox([
        new Rectangle(Vector.getZero(), new Vector(InspirationCardNode.width, InspirationCardNode.height)),
      ]),
      color = Color.Transparent,
    },
  ) {
    super();
    this.uuid = uuid;
    this.details = details;
    this.inspirationId = inspirationId;
    this.kind = kind;
    this.text = text;
    this.source = source;
    this.tags = tags;
    this.notes = notes;
    this.done = done;
    this.attachmentId = attachmentId;
    this.coverOf = coverOf;
    this.color = color;
    this.collisionBox = collisionBox;
  }
}
