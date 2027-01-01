#!/usr/bin/env node

import fs from "fs";
import os from "os";
import path from "path";
import yargs from "yargs";
import { hideBin } from "yargs/helpers";
import { fileURLToPath } from "url";
import { createRequire } from "module";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);

const GENERATOR_CLI_NPM_PACKAGE = "@forsakringskassan/openapi-node-generator-cli-npm";

/* Files and directories this CLI writes into the target repository, either
 * directly (the template) or via `npm install`/`npm run build` in it. None
 * of these need to be committed since they are fully reproducible from the
 * OpenAPI spec file by re-running this CLI. */
const REQUIRED_GITIGNORE_PATTERNS = [
    "node_modules",
    "package-lock.json",
    "package.json",
    "dist",
    "typescript-fetch",
    "build.mjs",
    "dts-config.js",
    "src/helpers.ts",
    "template",
    "tsconfig.json",
];

const GITIGNORE_BLOCK_START =
    "# >>> openapi-node-client-generator-cli: generated files, do not commit >>>";
const GITIGNORE_BLOCK_END = "# <<< openapi-node-client-generator-cli <<<";

const pkg = JSON.parse(
    fs.readFileSync(new URL("./package.json", import.meta.url), "utf-8"),
);
const { version, name } = pkg;

const argv = yargs(hideBin(process.argv))
    .version(version)
    .scriptName(name)
    .usage("Usage: $0 --package-name string --package-version string")
    .option("package-name", {
        type: "string",
        demandOption: "Must have a name for the package to be generated.",
        nargs: 1,
    })
    .option("package-version", {
        type: "string",
        demandOption: "Must have a name for the package to be generated.",
        nargs: 1,
    })
    .option("package-url", {
        type: "string",
        nargs: 1,
    })
    .option("openapi-spec-file", {
        type: "string",
        default: "openapi.yaml",
    })
    .option("dry-run", {
        type: "boolean",
        default: false,
    })
    .help()
    .alias("help", "h").argv;

run(argv);

async function run({ packageName, packageVersion, packageUrl, dryRun, openapiSpecFile }) {
    if (dryRun) {
        console.log(`\n*** Dry run enabled: nothing will be changed ***\n`);
    }
    const targetFolder = dryRun
        ? fs.mkdtempSync(path.join(os.tmpdir(), `temp-${packageName}-`))
        : process.cwd();

    console.log(`Creating package: ${packageName}@${packageVersion}`);
    console.log(`Using OpenAPI spec file: ${openapiSpecFile}`);
    console.log(`Generating to: ${targetFolder}`);

    const templatePath = path.join(__dirname, "template");
    fs.cpSync(templatePath, targetFolder, { recursive: true });

    const createdPkgJsonPath = path.join(targetFolder, "package.json");
    const createdPkgJsonContent = fs.readFileSync(createdPkgJsonPath, "utf-8").replaceAll(" openapi.yaml ",` ${openapiSpecFile} `)
    const createdPkg = JSON.parse(createdPkgJsonContent);
    createdPkg.private = false;
    createdPkg.version = packageVersion;
    createdPkg.name = packageName;
    createdPkg.homepage = packageUrl;
    createdPkg.bugs = `${packageUrl}/issues`;
    createdPkg.repository = {
        type: "git",
        url: `${packageUrl}.git`,
    };
    if (createdPkg.dependencies?.[GENERATOR_CLI_NPM_PACKAGE]) {
        createdPkg.dependencies[GENERATOR_CLI_NPM_PACKAGE] =
            resolveInstalledVersion(GENERATOR_CLI_NPM_PACKAGE);
    }
    fs.writeFileSync(createdPkgJsonPath, JSON.stringify(createdPkg, null, 2), "utf-8");

    console.log(`Patched ${createdPkgJsonPath}`);

    const gitignorePath = path.join(targetFolder, ".gitignore");
    updateGitignore(gitignorePath, REQUIRED_GITIGNORE_PATTERNS);

    console.log(`Updated ${gitignorePath}`);
}

/**
 * Ensures every pattern in `requiredPatterns` is present in the .gitignore
 * at `gitignorePath`, without touching anything else already in that file.
 *
 * Patterns already covered by the file (inside or outside the managed
 * block) are left where they are. Missing ones are (re)written into a single
 * marker-delimited block, so a later run that no longer requires a pattern
 * removes it again, while hand-written content is never touched.
 */
function updateGitignore(gitignorePath, requiredPatterns) {
    const existing = fs.existsSync(gitignorePath)
        ? fs.readFileSync(gitignorePath, "utf-8")
        : "";
    const lines = existing.split(/\r?\n/);

    const normalize = (line) => line.trim().replace(/\/+$/, "");

    const blockStart = lines.indexOf(GITIGNORE_BLOCK_START);
    const blockEnd = lines.indexOf(GITIGNORE_BLOCK_END);
    const hasBlock = blockStart !== -1 && blockEnd !== -1 && blockEnd > blockStart;

    const linesOutsideBlock = hasBlock
        ? [...lines.slice(0, blockStart), ...lines.slice(blockEnd + 1)]
        : lines;
    const patternsOutsideBlock = new Set(
        linesOutsideBlock.map(normalize).filter(Boolean),
    );

    const missingPatterns = requiredPatterns.filter(
        (pattern) => !patternsOutsideBlock.has(normalize(pattern)),
    );

    const before = hasBlock ? lines.slice(0, blockStart) : lines;
    const after = hasBlock ? lines.slice(blockEnd + 1) : [];
    while (before.length > 0 && before[before.length - 1] === "") {
        before.pop();
    }

    if (missingPatterns.length === 0) {
        if (!hasBlock) {
            /* nothing required is missing, and nothing to clean up */
            return;
        }
        fs.writeFileSync(
            gitignorePath,
            [...before, ...after].join("\n").replace(/\n*$/, "\n"),
            "utf-8",
        );
        return;
    }

    const block = [GITIGNORE_BLOCK_START, ...missingPatterns, GITIGNORE_BLOCK_END];
    const newLines = [
        ...before,
        ...(before.length > 0 ? [""] : []),
        ...block,
        ...after,
    ];
    fs.writeFileSync(
        gitignorePath,
        newLines.join("\n").replace(/\n*$/, "\n"),
        "utf-8",
    );
}

function resolveInstalledVersion(packageName) {
    // template/package.json is built by copy-template.sh before semantic-release
    // bumps versions, so its pinned dependency version is always stale by one
    // release. Read the version actually installed alongside this CLI instead,
    // which is guaranteed to exist on the registry.
    const pkgJsonPath = require.resolve(`${packageName}/package.json`);
    return JSON.parse(fs.readFileSync(pkgJsonPath, "utf-8")).version;
}
