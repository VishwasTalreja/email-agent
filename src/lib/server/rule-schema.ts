import { z } from "zod";

export const RuleBody = z.object({
  description: z.string().trim().min(5, "Describe the type of email (at least 5 characters)").max(500),
  instructions: z.string().trim().max(1000).nullable().optional(),
  enabled: z.boolean().optional(),
});
