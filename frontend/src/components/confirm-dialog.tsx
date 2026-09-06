import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/** 破坏性/批量操作的二次确认对话框(替代原生 confirm);确认按钮默认主色,不可恢复操作传 destructive */
export function ConfirmDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmText?: string;
  confirmVariant?: "default" | "destructive";
  busy?: boolean;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>{props.description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            取消
          </Button>
          <Button variant={props.confirmVariant ?? "default"} onClick={props.onConfirm} disabled={props.busy}>
            {props.busy ? "处理中…" : (props.confirmText ?? "确认")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
