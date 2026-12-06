import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/kit/dialog.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/ui/kit/alert-dialog.tsx";

/**
 * DEF-48: диалоги объявлены модальными, фокус возвращается на открывающий контрол.
 *
 * Все диалоги приложения открываются управляемым `open` (кнопка, хоткей, строка таблицы,
 * стор настроек), а не `<DialogTrigger>` — именно этот случай и покрывается здесь:
 * без useOpenerFocusRestore фокус после закрытия оставался в <body>.
 */
function ControlledDialog() {
  const [open, setOpen] = useState(false);
  return (
      <>
        <button onClick={() => setOpen(true)}>Открыть диалог</button>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Заголовок</DialogTitle>
            </DialogHeader>
            <DialogDescription>Описание</DialogDescription>
            <button onClick={() => setOpen(false)}>Отмена</button>
          </DialogContent>
        </Dialog>
      </>
  );
}

function ControlledAlertDialog({ onAction }: { onAction: () => void }) {
  const [open, setOpen] = useState(false);
  return (
      <>
        <button onClick={() => setOpen(true)}>Удалить запись</button>
        <AlertDialog open={open} onOpenChange={setOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Удалить?</AlertDialogTitle>
              <AlertDialogDescription>Это действие нельзя отменить.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Отмена</AlertDialogCancel>
              <AlertDialogAction onClick={onAction}>Удалить</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </>
  );
}

const opener = () => screen.getByRole("button", { name: /Открыть диалог|Удалить запись/ });

describe("DialogContent (DEF-48)", () => {
  it("объявляет диалог модальным", async () => {
    const user = userEvent.setup();
    render(<ControlledDialog />);

    await user.click(opener());

    expect(screen.getByRole("dialog")).toHaveAttribute("aria-modal", "true");
  });

  it("возвращает фокус на открывающую кнопку после Esc", async () => {
    const user = userEvent.setup();
    render(<ControlledDialog />);
    const before = opener();

    await user.click(before);
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.keyboard("{Escape}");

    await vi.waitFor(() => expect(document.activeElement).toBe(before));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("возвращает фокус на открывающую кнопку после «Отмена»", async () => {
    const user = userEvent.setup();
    render(<ControlledDialog />);
    const before = opener();

    await user.click(before);
    await user.click(screen.getByRole("button", { name: "Отмена" }));

    await vi.waitFor(() => expect(document.activeElement).toBe(before));
  });

  it("сохраняет ловушку фокуса: Tab не выходит за пределы диалога", async () => {
    const user = userEvent.setup();
    render(<ControlledDialog />);

    await user.click(opener());
    for (let i = 0; i < 6; i++) {
      await user.keyboard("{Tab}");
      expect(document.activeElement?.closest('[role="dialog"]')).not.toBeNull();
    }
    for (let i = 0; i < 6; i++) {
      await user.keyboard("{Shift>}{Tab}{/Shift}");
      expect(document.activeElement?.closest('[role="dialog"]')).not.toBeNull();
    }
  });
});

describe("AlertDialogContent (DEF-48)", () => {
  it("объявляет подтверждение модальным", async () => {
    const user = userEvent.setup();
    render(<ControlledAlertDialog onAction={vi.fn()} />);

    await user.click(opener());

    expect(screen.getByRole("alertdialog")).toHaveAttribute("aria-modal", "true");
  });

  it("возвращает фокус на открывающую кнопку после «Отмена»", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<ControlledAlertDialog onAction={onAction} />);
    const before = opener();

    await user.click(before);
    await user.click(screen.getByRole("button", { name: "Отмена" }));

    await vi.waitFor(() => expect(document.activeElement).toBe(before));
    expect(onAction).not.toHaveBeenCalled();
  });
});
