import type { ReactNode } from "react";
import { HelpCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/**
 * The two assistants share one frame: the chat takes the whole page beside the
 * side menu (like WhatsApp on a desktop), the messages and the typing box sit
 * in a centred column, and the how-to lives behind a ? button.
 */

/** "• a / b (or c)" lines → ["a", "b"]: each example on its own, ready to type. */
export function parseExamples(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.replace(/^\s*[•\-*]\s*/, "").trim())
    .flatMap((l) => l.split(" / "))
    .map((l) => l.replace(/\s*\([^)]*\)\s*$/, "").trim())
    .filter(Boolean);
}

/** The ? button: the how-to text and every example; tapping one fills the box. */
export function BotHelp({
  label,
  title,
  intro,
  pickHint,
  examples,
  live = [],
  liveTitle,
  formatsTitle,
  onPick,
}: {
  label: string;
  title: string;
  intro?: string;
  pickHint: string;
  /** The ways to say things, with «name» where a real one goes. */
  examples: string[];
  /** Suggestions from the user's own work right now, shown first. */
  live?: string[];
  liveTitle?: string;
  formatsTitle?: string;
  onPick: (text: string) => void;
}) {
  const chips = (list: string[]) => (
    <div className="flex flex-wrap gap-1.5">
      {list.map((x) => (
        <button
          key={x}
          type="button"
          dir="auto"
          className="rounded-full border border-border bg-muted/50 px-2.5 py-1 text-start text-xs hover:border-primary hover:bg-primary/5"
          onClick={() => onPick(x)}
          data-bot-example
        >
          {x}
        </button>
      ))}
    </div>
  );
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label} title={label} data-bot-help>
          <HelpCircle className="h-5 w-5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[70dvh] w-80 overflow-y-auto p-3" data-bot-help-panel>
        <div className="mb-2 text-sm font-semibold">{title}</div>
        {intro && <p className="mb-3 whitespace-pre-line text-xs leading-relaxed text-muted-foreground">{intro}</p>}
        <p className="mb-2 text-[11px] text-muted-foreground">{pickHint}</p>
        {live.length > 0 && (
          <div className="mb-3" data-bot-help-live>
            {liveTitle && <div className="mb-1.5 text-xs font-medium">{liveTitle}</div>}
            {chips(live)}
          </div>
        )}
        {formatsTitle && live.length > 0 && <div className="mb-1.5 text-xs font-medium">{formatsTitle}</div>}
        {chips(examples)}
      </PopoverContent>
    </Popover>
  );
}

/** A new chat: the one-line welcome and a few examples in the middle; gone once it starts. */
export function BotEmpty({
  icon,
  text,
  examples,
  onPick,
}: {
  icon: ReactNode;
  text: string;
  examples: string[];
  onPick: (text: string) => void;
}) {
  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-4 px-4 py-10 text-center" data-bot-empty>
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-primary">{icon}</span>
      <p className="max-w-md text-sm text-muted-foreground">{text}</p>
      <div className="flex max-w-xl flex-wrap justify-center gap-2">
        {examples.map((x) => (
          <button
            key={x}
            type="button"
            dir="auto"
            className="rounded-full border border-border bg-card px-3 py-1.5 text-sm shadow-sm hover:border-primary"
            onClick={() => onPick(x)}
            data-bot-example
          >
            {x}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The page frame: full height under the top bar, no card around it. */
export const BOT_FRAME = "flex h-[calc(100dvh-4rem)] flex-col overflow-hidden bg-card";
/** The centred column the messages and the typing box share. */
export const BOT_COLUMN = "mx-auto w-full max-w-3xl";
