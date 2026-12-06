import { Alert as NativeAlert, Platform, type AlertButton } from 'react-native';

function webAlert(title: string, message?: string, buttons?: AlertButton[]): void {
  const text = message ? `${title}\n\n${message}` : title;
  const cancel = buttons?.find((b) => b.style === 'cancel');
  const action = buttons?.find((b) => b !== cancel);

  if (!action || !cancel) {
    window.alert(text);
    (action ?? cancel)?.onPress?.();
    return;
  }

  if (window.confirm(text)) {
    action.onPress?.();
  } else {
    cancel.onPress?.();
  }
}

export const Alert = {
  alert:
    Platform.OS === 'web'
      ? webAlert
      : (...args: Parameters<typeof NativeAlert.alert>) => NativeAlert.alert(...args),
};
