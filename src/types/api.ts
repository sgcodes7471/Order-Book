export type ApiErrorBody = {
  reason: string;
  message: string;
  series?: string;
};

export type ApiResponse<Data extends object, Failure extends object = ApiErrorBody> =
  | Data
  | Failure;
