import PieMenuPage from "./pie-menu";

// 主题、画布动画、音效在「设置 → 外观」里；顶部菜单栏（core/research/ResearchMenu.ts）和
// 白板右键菜单（core/research/BoardContextMenu.ts）都是固定的，这里可以编辑快捷操作菜单
export default function MenusTab() {
  return (
    <div className="flex h-full min-h-0 flex-col overflow-auto p-4">
      <PieMenuPage />
    </div>
  );
}
