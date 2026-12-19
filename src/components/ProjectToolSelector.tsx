import { Box, Terminal } from "lucide-react";
import { WorkspaceChoice, WorkspaceChoices } from "./ui/workspace-choices";

const tools = [
  { id: "node", label: "Node.js", Icon: Terminal },
  { id: "python", label: "Python", Icon: Box },
] as const;
export type Tool = (typeof tools)[number]["id"];

export function ProjectToolSelector({
  selected,
  select,
}: {
  selected: Tool;
  select: (tool: Tool) => void;
}) {
  return (
    <WorkspaceChoices label="核对项目环境">
      {tools.map(({ id, label, Icon }) => (
        <WorkspaceChoice
          key={id}
          label={label}
          icon={<Icon />}
          selected={selected === id}
          aria-controls="project-runtime-check"
          onClick={() => select(id)}
        />
      ))}
    </WorkspaceChoices>
  );
}
