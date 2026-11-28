export type InvestorIdentity = {
  client_code: string;
  pan: string;
  category: "I" | "II" | "III" | "IV";
};

declare module "express-serve-static-core" {
  interface Locals {
    investor?: InvestorIdentity;
  }
}
