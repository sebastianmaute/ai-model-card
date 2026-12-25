import { TEST_DATABASE_COUNT, prepareDatabase, testDatabaseName } from "./databases";

export default async function setup(): Promise<void> {
  const numbers = Array.from({ length: TEST_DATABASE_COUNT }, (_, index) => index + 1);
  await Promise.all(numbers.map((number) => prepareDatabase(testDatabaseName(number))));
}
