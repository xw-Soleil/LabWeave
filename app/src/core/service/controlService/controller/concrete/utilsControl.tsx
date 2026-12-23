import { Project, ProjectState, service } from "@/core/Project";
import { TabWorkspace } from "@/core/TabWorkspace";
import { edgeLabelInputStyle } from "@/core/research/EdgeLabel";
import { sectionNameInput } from "@/core/research/SectionNames";
import { openTextNodeEditor } from "@/core/research/TextNodeEditor";
import { Settings } from "@/core/service/Settings";
import { EntityCreateFlashEffect } from "@/core/service/feedbackService/effectEngine/concrete/EntityCreateFlashEffect";
import { RectangleLittleNoteEffect } from "@/core/service/feedbackService/effectEngine/concrete/RectangleLittleNoteEffect";
import type { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import type { StageObject } from "@/core/stage/stageObject/abstract/StageObject";
import type { Edge } from "@/core/stage/stageObject/association/Edge";
import { LineEdge } from "@/core/stage/stageObject/association/LineEdge";
import { MultiTargetUndirectedEdge } from "@/core/stage/stageObject/association/MutiTargetUndirectedEdge";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import type { Direction } from "@/types/directions";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { toast } from "sonner";
import { isResizableEntity } from "./ControllerEntityResize";
import { autoChangeTextNodeToReferenceBlock, AutoCompleteManager, LatexPreviewManager } from "./utilsControlTools";

/**
 * 这里是专门存放代码相同的地方
 *    因为有可能多个控制器公用同一个代码，
 */
@service("controllerUtils")
export class ControllerUtils {
  private readonly autoComplete: AutoCompleteManager;
  constructor(private readonly project: Project) {
    this.autoComplete = new AutoCompleteManager(project);
  }

  private viewRectangleToClient(rectangle: Rectangle) {
    const scale = this.project.canvas.viewToClientScale();
    return new Rectangle(
      this.project.canvas.viewToClient(rectangle.location),
      new Vector(rectangle.width * scale.x, rectangle.height * scale.y),
    );
  }

  /**
   * 编辑节点
   * @param at 双击在哪里（世界坐标），光标就落在那里；全选时用不上
   */
  editTextNode(clickedNode: TextNode, selectAll = true, at?: Vector) {
    this.project.controller.isCameraLocked = true;
    // 停止摄像机漂移
    this.project.camera.stopImmediately();
    // 停止实体移动漂移
    this.project.entityMoveManager.stopImmediately();
    // 编辑节点
    const textBeforeEdit = clickedNode.text;
    const hadUnsavedChanges = this.project.projectState === ProjectState.Unsaved;
    // 进入编辑状态时，取消所有其他节点的选中，只保留当前节点选中
    this.project.stageManager.clearSelectAll();
    clickedNode.isSelected = true;
    clickedNode.isEditing = true;
    // 添加进入编辑状态的闪烁特效（只在默认缩放级别时显示）
    if (this.project.camera.isDefaultZoom()) {
      this.project.effects.addEffect(
        RectangleLittleNoteEffect.fromUtilsLittleNote(
          clickedNode,
          this.project.stageStyleManager.currentStyle.effects.successShadow,
        ),
      );
    }
    const relayoutTreeWhileEditing = () => {
      const rootNodes = this.project.graphMethods.getRoots(clickedNode, true);
      if (rootNodes.length !== 1) {
        return;
      }
      const rootNode = rootNodes[0];
      const validationResult = this.project.graphMethods.validateTreeStructure(rootNode, true);
      if (!validationResult.isValid) {
        return;
      }
      this.project.autoLayoutFastTree.autoLayoutFastTreeMode(rootNode);
      rootNode.isSelected = false;
      clickedNode.isSelected = true;
    };
    let lastAutoCompleteTabId: string | undefined;
    const closeAutoComplete = () => {
      if (lastAutoCompleteTabId) void TabWorkspace.close(lastAutoCompleteTabId);
      lastAutoCompleteTabId = undefined;
    };
    // 实时 LaTeX 预览管理器（输入 $...$ 时在节点下方显示）
    const latexPreview = new LatexPreviewManager();

    openTextNodeEditor(this.project, clickedNode, {
      selectAll,
      at,
      onChange: (editor, isTyping) => {
        const text = editor.value;
        clickedNode.rename(text);
        if (Settings.textNodeAutoFormatTreeWhenInput) {
          relayoutTreeWhileEditing();
        }
        // 自动调整它的外层框的大小
        for (const section of this.project.sectionMethods.getFatherSectionsList(clickedNode)) {
          section.adjustLocationAndSize();
        }
        // 自动补全逻辑
        closeAutoComplete();
        if (isTyping) {
          this.autoComplete.handle(text, clickedNode, editor, (value) => {
            lastAutoCompleteTabId = value;
          });
        }
        // 实时 LaTeX 预览：检测光标附近的 $...$ 片段
        const cursor = editor.selectionStart;
        const latexContent = LatexPreviewManager.getInlineLatexAtCursor(
          text,
          text[cursor - 1] === "$" ? cursor - 1 : cursor,
        );
        if (latexContent === null) latexPreview.remove();
        else {
          const rectView = this.project.renderer.transformWorld2View(clickedNode.collisionBox.getRectangle());
          latexPreview.update(latexContent, this.viewRectangleToClient(rectView));
        }
      },
      onFinish: (text) => {
        closeAutoComplete();
        latexPreview.remove();
        if (clickedNode.text !== text) clickedNode.rename(text);
        clickedNode.isEditing = false;
        this.project.controller.isCameraLocked = false;
        if (clickedNode.text !== textBeforeEdit) {
          this.project.historyManager.recordStep();
        } else if (hadUnsavedChanges) {
          // 编辑时框是原文的大小，自动保存可能已经把它存进了文件，再存一次
          this.project.projectState = ProjectState.Unsaved;
        }
        void autoChangeTextNodeToReferenceBlock(this.project, clickedNode);
      },
    });
  }

  editEdgeText(edge: Edge | MultiTargetUndirectedEdge, selectAll = true): Promise<void> {
    this.project.controller.isCameraLocked = true;
    this.project.camera.stopImmediately();
    return this.project.inputElement
      .textarea(edge.text, (text) => edge.rename(text), edgeLabelInputStyle(this.project, edge), selectAll)
      .then(() => {
        this.project.controller.isCameraLocked = false;
        this.project.historyManager.recordStep();
      });
  }

  /**
   * 通过快捷键的方式来打开Entity的详细信息编辑
   */
  editNodeDetailsByKeyboard() {
    const nodes = this.project.stageManager.getEntities().filter((node) => node.isSelected);
    if (nodes.length === 0) {
      toast.error("请先选择一个节点，才能编辑详细信息");
      return;
    }
    this.editNodeDetails(nodes[0]);
  }

  async editNodeDetails(clickedNode: Entity) {
    // this.project.controller.isCameraLocked = true;
    // 编辑节点详细信息的视野移动锁定解除，——用户：快深频
    const { default: NodeDetailsWindow } = await import("@/sub/NodeDetailsWindow");
    if (!this.project.stage.includes(clickedNode)) return;
    NodeDetailsWindow.open(clickedNode.details, (value) => {
      clickedNode.details = value;
      // 向孪生兄弟同步 details
      this.project.syncAssociationManager.syncFrom(clickedNode, "details");
    });
  }

  async addTextNodeByLocation(location: Vector, selectCurrent: boolean = false, autoEdit: boolean = false) {
    const sections = this.project.sectionMethods.getSectionsByInnerLocation(location);
    // 新建节点
    const uuid = await this.project.nodeAdder.addTextNodeByClick(location, sections, selectCurrent);
    if (autoEdit) {
      // 自动进入编辑模式
      this.textNodeInEditModeByUUID(uuid);
    }
    return uuid;
  }
  createConnectPoint(location: Vector) {
    const sections = this.project.sectionMethods.getSectionsByInnerLocation(location);
    this.project.nodeAdder.addConnectPoint(location, sections);
  }

  addTextNodeFromCurrentSelectedNode(direction: Direction, selectCurrent = false) {
    this.project.nodeAdder.addTextNodeFromCurrentSelectedNode(direction, [], selectCurrent).then((uuid) => {
      setTimeout(() => {
        this.textNodeInEditModeByUUID(uuid);
      });
    });
  }

  textNodeInEditModeByUUID(uuid: string) {
    const createNode = this.project.stageManager.getTextNodeByUUID(uuid);
    if (createNode === null) {
      // 说明 创建了立刻删掉了
      return;
    }
    // 整特效
    this.project.effects.addEffect(EntityCreateFlashEffect.fromCreateEntity(createNode));
    this.editTextNode(createNode);
  }

  /**
   * 检测鼠标是否点击到了某个stage对象上
   * @param clickedLocation
   */
  getClickedStageObject(clickedLocation: Vector) {
    let clickedStageObject: StageObject | null = this.project.stageManager.findEntityByLocation(clickedLocation);
    // 补充：在大标题覆盖形态下，空白区域也应该稳定命中对应的 Section。
    if (clickedStageObject === null) {
      const clickedSections = this.project.sectionMethods.getSectionsByInnerLocation(clickedLocation);
      clickedStageObject =
        clickedSections.find((section) => this.project.sectionMethods.isSectionBigTitleActive(section)) ?? null;
    }
    if (clickedStageObject === null) {
      for (const association of this.project.stageManager.getAssociations()) {
        if (!association.isPhysical) {
          continue; // 非物理对象（如 SyncAssociation）不参与点击检测
        }
        if (association instanceof LineEdge) {
          if (association.target.isHiddenBySectionCollapse && association.source.isHiddenBySectionCollapse) {
            continue;
          }
        }
        if (association.isIntersectsWithLocation(clickedLocation)) {
          clickedStageObject = association;
          break;
        }
      }
    }
    return clickedStageObject;
  }

  /**
   * 鼠标是否点击在了调整大小的小框上
   * @param clickedLocation
   */
  isClickedResizeRect(clickedLocation: Vector): boolean {
    const selectedEntities = this.project.stageManager.getSelectedStageObjects();

    for (const selectedEntity of selectedEntities) {
      if (isResizableEntity(selectedEntity) && selectedEntity.getResizeHandleRect().isPointIn(clickedLocation)) {
        return true;
      }
      if (selectedEntity instanceof Section && selectedEntity.findResizeHandle(clickedLocation)) {
        return true;
      }
    }
    return false;
  }

  /**
   * 将选中的内容标准化
   * 如果选中了外层的section，也选中了内层的物体，则取消选中内部的物体
   */
  public selectedEntityNormalizing() {
    const selectedEntities = this.project.stageManager.getSelectedEntities();
    const shallowerSections = this.project.sectionMethods.shallowerSection(
      selectedEntities.filter((entity) => entity instanceof Section),
    );
    const shallowerEntities = this.project.sectionMethods.shallowerNotSectionEntities(selectedEntities);
    for (const entity of selectedEntities) {
      if (entity instanceof Section) {
        if (!shallowerSections.includes(entity)) {
          entity.isSelected = false;
        }
      } else {
        if (!shallowerEntities.includes(entity)) {
          entity.isSelected = false;
        }
      }
    }
  }

  editSectionTitle(section: Section) {
    if (this.project.sectionMethods.isObjectBeLockedBySection(section)) {
      toast.error("无法编辑已锁定的section");
      return;
    }
    this.project.controller.isCameraLocked = true;
    this.project.camera.stopImmediately();
    const place = sectionNameInput(this.project, section);
    section.isEditingTitle = true;
    const clientScale = this.project.canvas.viewToClientScale();
    this.project.inputElement
      .input(this.project.canvas.viewToClient(place.location), section.text, (text) => section.rename(text), {
        position: "fixed",
        resize: "none",
        boxSizing: "border-box",
        padding: "0",
        width: `${place.width * clientScale.x}px`,
        fontSize: `${place.size * clientScale.x}px`,
        lineHeight: "1.5",
        textAlign: place.align,
        borderRadius: "4px",
        backgroundColor: "transparent",
        color: this.project.stageStyleManager.currentStyle.StageObjectBorder.toString(),
        outline: `solid 2px ${this.project.stageStyleManager.currentStyle.effects.successShadow.toNewAlpha(0.25).toString()}`,
      })
      .then(() => {
        section.isEditingTitle = false;
        this.project.controller.isCameraLocked = false;
        this.project.historyManager.recordStep();
      });
  }
}
