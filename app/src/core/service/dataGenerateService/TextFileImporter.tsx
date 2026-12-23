import { Project } from "@/core/Project";
import { Renderer } from "@/core/render/canvas2d/renderer";
import { TEXT_PADDING } from "@/core/research/CardLook";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { open } from "@tauri-apps/plugin-dialog";
import { readFile } from "@tauri-apps/plugin-fs";

export namespace TextFileImporter {
  export async function importTextFiles(project: Project): Promise<number> {
    const pathList = await open({
      title: "选择文本文件",
      directory: false,
      multiple: true,
      filters: [
        {
          name: "文本文件",
          extensions: [
            "txt",
            "md",
            "markdown",
            "json",
            "csv",
            "xml",
            "html",
            "css",
            "js",
            "ts",
            "tsx",
            "jsx",
            "py",
            "java",
            "c",
            "cpp",
            "h",
            "hpp",
            "go",
            "rs",
            "rb",
            "php",
            "sql",
            "sh",
            "bat",
            "yaml",
            "yml",
            "toml",
            "ini",
            "conf",
            "log",
          ],
        },
      ],
    });

    if (!pathList) {
      return 0;
    }

    const paths = Array.isArray(pathList) ? pathList : [pathList];
    let importedCount = 0;

    const startX = 100;
    const gap = 50;
    // 四列，每个框接在自己那一列的最下面
    const columnBottoms = [100, 100, 100, 100];
    const columnWidth = TextNode.AUTO_WRAP_EM * Renderer.FONT_SIZE + TEXT_PADDING.x * 2;

    for (let i = 0; i < paths.length; i++) {
      const path = paths[i];
      try {
        const content = await readFile(path);
        const text = new TextDecoder().decode(content);
        const fileName = path.split(/[/\\]/).pop() || "未命名";

        const col = i % columnBottoms.length;
        const location = new Vector(startX + col * (columnWidth + gap), columnBottoms[col]);

        const node = new TextNode(project, {
          text: `【${fileName}】\n\n${text.slice(0, 2000)}${text.length > 2000 ? "..." : ""}`,
          color: new Color(0, 0, 0, 0),
          collisionBox: new CollisionBox([new Rectangle(location, Vector.getZero())]),
        });

        project.stageManager.add(node);
        columnBottoms[col] = node.rectangle.bottom + gap;
        importedCount++;
      } catch (error) {
        console.error(`导入文件失败: ${path}`, error);
      }
    }

    if (importedCount > 0) {
      project.historyManager.recordStep();
    }

    return importedCount;
  }

  export async function getTextFileContent(): Promise<{ fileName: string; content: string } | null> {
    const pathList = await open({
      title: "选择文本文件",
      directory: false,
      multiple: false,
      filters: [
        {
          name: "文本文件",
          extensions: ["txt", "md", "markdown", "json", "csv"],
        },
      ],
    });

    if (!pathList) {
      return null;
    }

    const path = Array.isArray(pathList) ? pathList[0] : pathList;

    try {
      const content = await readFile(path);
      const text = new TextDecoder().decode(content);
      const fileName = path.split(/[/\\]/).pop() || "未命名";

      return { fileName, content: text };
    } catch (error) {
      console.error(`读取文件失败: ${path}`, error);
      return null;
    }
  }
}
