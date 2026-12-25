import { getDb } from "@/db/client";
import { NotFound } from "@/domain/errors";
import { modelName } from "@/services/queries";
import { getVersion } from "@/services/registry";

/** The page itself then says that there is nothing here. */
const NOTHING = "Not found";

async function orNothing(title: Promise<string>): Promise<string> {
  try {
    return await title;
  } catch (error) {
    if (error instanceof NotFound) return NOTHING;
    throw error;
  }
}

/** Names the version, so that several open tabs can be told apart. */
export const versionTitle = (versionId: string, titleOf = (name: string): string => name): Promise<string> =>
  orNothing(getVersion(getDb(), versionId).then(({ model, label }) => titleOf(`${model.name} ${label}`)));

export const modelTitle = (modelId: string): Promise<string> => orNothing(modelName(getDb(), modelId));
