import * as React from "react";
import { Button, type ButtonProps } from "@/components/ui/button";

/**
 * 两步确认按钮(禁止原生 confirm):首次点击进入红色待确认态,
 * 再次点击才执行 onConfirm;4 秒无操作自动还原。
 */
export function TwoStepButton({
  confirmText,
  onConfirm,
  onArm,
  ...props
}: Omit<ButtonProps, "onClick"> & { confirmText: string; onConfirm: () => void; onArm?: () => void }) {
  const [armed, setArmed] = React.useState(false);
  const timer = React.useRef<number | undefined>(undefined);

  React.useEffect(() => () => window.clearTimeout(timer.current), []);

  const handleClick = () => {
    if (armed) {
      window.clearTimeout(timer.current);
      setArmed(false);
      onConfirm();
      return;
    }
    setArmed(true);
    onArm?.();
    timer.current = window.setTimeout(() => setArmed(false), 4000);
  };

  return (
    <Button type="button" {...props} variant={armed ? "destructive" : (props.variant ?? "default")} onClick={handleClick}>
      {armed ? confirmText : props.children}
    </Button>
  );
}
