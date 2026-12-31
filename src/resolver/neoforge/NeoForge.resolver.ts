import { createHash } from 'crypto'
import { mkdirs, pathExists } from 'fs-extra/esm'
import { lstat, readFile, rename, writeFile } from 'fs/promises'
import got from 'got'
import { Module, Type } from 'helios-distribution-types'
import StreamZip from 'node-stream-zip'
import { dirname, join, resolve } from 'path'
import { URL } from 'url'
import { NeoForgeInstallProfile, NeoForgeLibrary, NeoForgeVersion } from '../../model/forge/NeoForgeInstaller.js'
import { RepoStructure } from '../../structure/repo/Repo.struct.js'
import { LoggerUtil } from '../../util/LoggerUtil.js'
import { MavenUtil } from '../../util/MavenUtil.js'
import { MinecraftVersion } from '../../util/MinecraftVersion.js'
import { VersionUtil } from '../../util/VersionUtil.js'
import { BaseResolver } from '../BaseResolver.js'

/**
 * Lists what is needed to install NeoForge: its installer, its libraries and its version file.
 *
 * Nothing of Minecraft is copied. The libraries are downloaded from the sites of NeoForge and Mojang, and the launcher
 * runs the installer, which prepares the files of the game on the player's computer. Only the version file, which is
 * inside the installer, is saved in the repository.
 */
export class NeoForgeResolver extends BaseResolver {

    private static readonly logger = LoggerUtil.getLogger('NeoForgeResolver')
    private static readonly REMOTE_REPOSITORY = 'https://maven.neoforged.net/releases/'

    private readonly repoStructure: RepoStructure

    /** Mods are given to the game with --fml.modLists, which is tried only with these versions. */
    public static isForVersion(version: MinecraftVersion, libraryVersion: string): boolean {
        return VersionUtil.isVersionAcceptable(version, [21]) && libraryVersion.startsWith('21.1.')
    }

    constructor(
        absoluteRoot: string,
        relativeRoot: string,
        baseUrl: string,
        protected loaderVersion: string,
        protected minecraftVersion: MinecraftVersion
    ) {
        super(absoluteRoot, relativeRoot, baseUrl)
        this.repoStructure = new RepoStructure(absoluteRoot, relativeRoot, 'neoforge')
    }

    public isForVersion(version: MinecraftVersion, libraryVersion: string): boolean {
        return NeoForgeResolver.isForVersion(version, libraryVersion)
    }

    public async getModule(): Promise<Module> {
        const id = `net.neoforged:neoforge:${this.loaderVersion}:installer`
        const url = new URL(MavenUtil.mavenIdentifierAsPath(id), NeoForgeResolver.REMOTE_REPOSITORY).toString()
        const installer = await this.download(MavenUtil.mavenIdentifierAsPath(id), url)

        const zip = new StreamZip.async({ file: installer })
        let versionFile: Buffer
        let profile: NeoForgeInstallProfile
        try {
            versionFile = await zip.entryData('version.json')
            profile = JSON.parse((await zip.entryData('install_profile.json')).toString('utf8')) as NeoForgeInstallProfile
        } finally {
            await zip.close()
        }
        if (profile.minecraft !== this.minecraftVersion.toString()) {
            throw new Error(`NeoForge ${this.loaderVersion} is for Minecraft ${profile.minecraft}, not ${this.minecraftVersion}.`)
        }

        const version = JSON.parse(versionFile.toString('utf8')) as NeoForgeVersion
        const forGame = new Set(version.libraries.map(({ name }) => name))
        const libraries: Module[] = []
        for (const library of profile.libraries) {
            libraries.push(await this.getLibrary(library, forGame.has(library.name)))
        }

        return {
            id,
            name: `NeoForge ${this.loaderVersion}`,
            type: Type.ForgeHosted,
            // The launcher runs this file. It is not a library of the game.
            classpath: false,
            artifact: await this.getArtifact(installer, url),
            subModules: [await this.saveVersionFile(version.id, versionFile), ...libraries]
        }
    }

    /** The version file, saved in the repository under the name that the installer gives it. */
    private async saveVersionFile(id: string, content: Buffer): Promise<Module> {
        const versions = this.repoStructure.getVersionRepoStruct()
        const path = join(versions.getContainerDirectory(), id, `${id}.json`)
        await mkdirs(dirname(path))
        await writeFile(path, content)
        return {
            id,
            name: 'NeoForge (version.json)',
            type: Type.VersionManifest,
            artifact: this.generateArtifact(content, await lstat(path), new URL(join('repo', 'versions', id, `${id}.json`), this.baseUrl).toString())
        }
    }

    private async getLibrary({ name, downloads: { artifact } }: NeoForgeLibrary, forGame: boolean): Promise<Module> {
        const path = await this.download(artifact.path, artifact.url, artifact.sha1)
        return {
            id: name,
            name: `NeoForge (${MavenUtil.getMavenComponents(name).artifact})`,
            type: Type.Library,
            ...(forGame ? {} : { classpath: false }),
            artifact: await this.getArtifact(path, artifact.url)
        }
    }

    private async getArtifact(path: string, url: string): Promise<Module['artifact']> {
        return this.generateArtifact(await readFile(path), await lstat(path), url)
    }

    /** Download a file to the cache, which is not published. Returns its path. */
    private async download(relativePath: string, url: string, sha1?: string): Promise<string> {
        const path = resolve(this.repoStructure.getCacheDirectory(), 'neoforge', relativePath)
        if (!await pathExists(path)) {
            NeoForgeResolver.logger.debug(`Downloading ${url}..`)
            const content = await got(url).buffer()
            await mkdirs(dirname(path))
            // Under another name until it is whole, or a file cut short would stay in the cache.
            await writeFile(`${path}.part`, content)
            await rename(`${path}.part`, path)
        }
        if (sha1 != null && createHash('sha1').update(await readFile(path)).digest('hex') !== sha1) {
            throw new Error(`${path} is not the file that the installer asks for. Delete it to download it again.`)
        }
        return path
    }

}
