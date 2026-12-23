import { AppError } from "./profile.ts";

const IMAGE = /^[a-z0-9]+(?:[._-]+[a-z0-9]+)*(?::[0-9]{1,5})?(?:\/[a-z0-9]+(?:[._-]+[a-z0-9]+)*)*$/;

/** A starting point for a server that has no compose file yet. The tag stays a variable, which is what makes going back possible. */
export function composeFile(input: Record<string, unknown>): string {
  const service = String(input.service ?? ""), image = String(input.image ?? ""), outside = Number(input.outside), inside = Number(input.inside);
  if (!/^[a-z0-9][a-z0-9_-]{0,40}$/.test(service)) throw new AppError("error.field", { field: "service" });
  if (!IMAGE.test(image) || image.length > 200) throw new AppError("error.image");
  const port = (n: number, field: string) => { if (!Number.isInteger(n) || n < 1 || n > 65535) throw new AppError("error.number", { field, min: "1", max: "65535" }); };
  port(outside, "outside"); port(inside, "inside");
  return `services:
  ${service}:
    image: "${image}:\${RELEASE_TAG:?set by DeployPilot}"
    restart: unless-stopped
    ports:
      - "${input.open === true ? "" : "127.0.0.1:"}${outside}:${inside}"
`;
}
