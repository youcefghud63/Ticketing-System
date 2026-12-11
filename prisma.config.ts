import { defineConfig } from "prisma/config";
import { databaseUrl } from "./server/database-url";

export default defineConfig({schema:"prisma/schema.prisma",datasource:{url:databaseUrl}});
