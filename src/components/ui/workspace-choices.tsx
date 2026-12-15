import type { ComponentProps, ReactNode } from "react";
import { Button } from "@radix-ui/themes/components/button";
import { List, Trigger } from "@radix-ui/react-tabs";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import "./workspace-choices.css";

type Choice = {
  label: string;
  icon: ReactNode;
  summary?: string;
};

export function WorkspaceChoices({
  className,
  label,
  ...props
}: ComponentProps<"div"> & { label: string }) {
  return (
    <div
      {...props}
      className={cn("workspace-switch workspace-choices", className)}
      role="group"
      aria-label={label}
    />
  );
}

function ChoiceBody({ label, icon, summary }: Choice) {
  return (
    <>
      <span className="workspace-choice-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="workspace-choice-label">{label}</span>
      {summary && (
        <>
          {" "}
          <span className="workspace-choice-summary" title={summary}>
            {summary}
          </span>
        </>
      )}
      <Check size={16} className="workspace-choice-check" aria-hidden="true" />
    </>
  );
}

export function WorkspaceChoice({
  className,
  label,
  icon,
  summary,
  selected,
  ...props
}: Omit<ComponentProps<typeof Button>, "children" | "color" | "size" | "variant"> &
  Choice & {
    selected: boolean;
  }) {
  return (
    <Button
      {...props}
      variant="ghost"
      className={cn("workspace-choice", className)}
      type="button"
      aria-pressed={selected}
    >
      <ChoiceBody label={label} icon={icon} summary={summary} />
    </Button>
  );
}

export function WorkspaceChoiceTabs(props: ComponentProps<typeof List>) {
  const { className, ...rest } = props;
  return <List {...rest} className={cn("workspace-switch workspace-choices", className)} />;
}

export function WorkspaceChoiceTab({ label, icon, summary, value }: Choice & { value: string }) {
  return (
    <Trigger value={value} asChild>
      <Button variant="ghost" className="workspace-choice">
        <ChoiceBody label={label} icon={icon} summary={summary} />
      </Button>
    </Trigger>
  );
}
