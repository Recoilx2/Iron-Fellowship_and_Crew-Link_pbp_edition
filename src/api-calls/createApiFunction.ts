import { createErrorSnackbar } from "providers/SnackbarProvider/useSnackbar";
import {
  logFailureReference,
  referenceForLogging,
  summariseErrorValue,
} from "functions/errorReference";
import { withReference } from "components/shared/Conversation/conversationFailure";

export type ApiFunction<Params, ReturnType> = (
  params: Params
) => Promise<ReturnType>;

export function createApiFunction<Params, Result>(
  apiFunction: ApiFunction<Params, Result>,
  friendlyErrorMessage: string
): ApiFunction<Params, Result> {
  return (params: Params) =>
    new Promise((resolve, reject) => {
      apiFunction(params)
        .then(resolve)
        .catch((e) => {
          // Short reference code per failure (story 38): the user sees only
          // the generic message plus this code, while details stay in logs.
          // The code is remembered against the error so a panel showing the
          // same failure reports the logged one, not a new one.
          const referenceCode = referenceForLogging(e);
          logFailureReference(referenceCode, summariseErrorValue(e));
          try {
            createErrorSnackbar(
              withReference(friendlyErrorMessage, referenceCode)
            );
          } catch {
            // No SnackbarProvider mounted (e.g. vitest): the toast cannot be
            // shown, but the caller must still get the rejection below.
          }
          reject(e);
        });
    });
}
