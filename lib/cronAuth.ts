import { NextResponse } from "next/server";

const CRON_SECRET_HEADER = "x-cron-secret";

export function getCronSecretHeaderName(): string {
  return CRON_SECRET_HEADER;
}

export function requireCronSecret(req: Request): NextResponse | null {
  const configuredSecret = process.env.CRON_SECRET;

  if (!configuredSecret) {
    console.error("CRON_SECRET is not configured — rejecting cron request");
    return NextResponse.json(
      { success: false, error: "CRON_SECRET not configured" },
      { status: 500 }
    );
  }

  const providedSecret = req.headers.get(CRON_SECRET_HEADER);

  if (providedSecret !== configuredSecret) {
    return NextResponse.json(
      { success: false, error: "Forbidden" },
      { status: 403 }
    );
  }

  return null;
}
