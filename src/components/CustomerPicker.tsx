import { useState } from "react";
import { Check, ChevronsUpDown, UserPlus } from "lucide-react";
import { useT } from "@/lib/i18n";
import { QuickAddCustomer } from "@/components/QuickAddCustomer";
import { latinDigits } from "@/lib/quote-ai";
import type { Customer } from "@/lib/types";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";

/**
 * Customer picker with search by name, customer number (101 or #101) or mobile.
 * With `allowAdd`, the list ends with "add a new customer" (what was typed is
 * filled in); the new customer, or an existing one with the same mobile, is picked.
 */
export function CustomerPicker({
  customers,
  value,
  onChange,
  placeholder,
  searchLabel,
  emptyLabel,
  className = "h-10",
  allowAdd = false,
}: {
  customers: Customer[];
  value: string;
  onChange: (id: string) => void;
  placeholder: string;
  searchLabel: string;
  emptyLabel: string;
  className?: string;
  allowAdd?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const typed = search.trim();
  const label = (c: Customer) =>
    `${c.customerNo ? `#${c.customerNo} ` : ""}${c.name}${c.mobile ? ` — ${c.mobile}` : ""}`;
  const current = customers.find((c) => c.id === value);
  return (
    <>
      <Popover
        open={open}
        onOpenChange={(v) => {
          setOpen(v);
          if (v) setSearch("");
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            role="combobox"
            aria-expanded={open}
            className={`flex ${className} w-full items-center justify-between gap-2 rounded-md border border-input bg-field focus:bg-card px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring`}
          >
            <span className={`truncate ${current ? "" : "text-muted-foreground"}`}>
              {current ? label(current) : placeholder}
            </span>
            <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
          <Command
            filter={(itemValue, search) => {
              const c = customers.find((x) => x.id === itemValue);
              if (!c) return 0;
              const q = latinDigits(search).trim().toLowerCase().replace(/^#/, "");
              const digits = q.replace(/\D/g, "");
              const byMobile =
                digits.length >= 4 &&
                latinDigits(c.mobile ?? "")
                  .replace(/\D/g, "")
                  .includes(digits);
              return c.name.toLowerCase().includes(q) ||
                String(c.customerNo ?? "").startsWith(q) ||
                byMobile
                ? 1
                : 0;
            }}
          >
            <CommandInput placeholder={searchLabel} value={search} onValueChange={setSearch} />
            <CommandList>
              <CommandEmpty>{emptyLabel}</CommandEmpty>
              {customers.map((c) => (
                <CommandItem
                  key={c.id}
                  value={c.id}
                  onSelect={() => {
                    onChange(c.id);
                    setOpen(false);
                  }}
                >
                  <Check
                    className={`h-4 w-4 me-2 ${c.id === value ? "opacity-100" : "opacity-0"}`}
                  />
                  {label(c)}
                </CommandItem>
              ))}
            </CommandList>
            {allowAdd && (
              <div className="border-t p-1">
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-sm px-2 py-2 text-start text-sm font-semibold text-primary hover:bg-accent"
                  onClick={() => {
                    setOpen(false);
                    setAdding(true);
                  }}
                  data-add-customer
                >
                  <UserPlus className="h-4 w-4 shrink-0" />
                  <span className="truncate">
                    {typed ? t("qcAddNamed").replace("{q}", typed) : t("qcAdd")}
                  </span>
                </button>
              </div>
            )}
          </Command>
        </PopoverContent>
      </Popover>
      {allowAdd && (
        <QuickAddCustomer
          open={adding}
          onClose={() => setAdding(false)}
          search={search}
          customers={customers}
          onPicked={onChange}
        />
      )}
    </>
  );
}
