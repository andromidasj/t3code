import { create } from "zustand";

export type SnoozeChoice = { readonly snoozedUntil: string };
type Request = {
  readonly resolve: (choice: SnoozeChoice | null) => void;
  readonly options: CustomSnoozeOptions;
};

// fork: the Inbox opens the dialog on 9 AM tomorrow and says what it snoozes.
export interface CustomSnoozeOptions {
  readonly initial?: Date;
  readonly description?: string;
}

export const useCustomSnoozeRequest = create<{ request: Request | null }>(() => ({
  request: null,
}));

export function requestCustomSnooze(
  options: CustomSnoozeOptions = {},
): Promise<SnoozeChoice | null> {
  useCustomSnoozeRequest.getState().request?.resolve(null);
  return new Promise((resolve) =>
    useCustomSnoozeRequest.setState({ request: { resolve, options } }),
  );
}

export function finishCustomSnooze(choice: SnoozeChoice | null) {
  const request = useCustomSnoozeRequest.getState().request;
  useCustomSnoozeRequest.setState({ request: null });
  request?.resolve(choice);
}
