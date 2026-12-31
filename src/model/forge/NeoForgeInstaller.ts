/** What this project reads of a library in the files of the NeoForge installer. */
export interface NeoForgeLibrary {
    name: string
    downloads: {
        artifact: {
            path: string
            url: string
            sha1: string
            size: number
        }
    }
}

/** version.json: how the game is started, and the libraries that it needs. */
export interface NeoForgeVersion {
    id: string
    libraries: NeoForgeLibrary[]
}

/** install_profile.json: the libraries that the installer needs, those of the game included. */
export interface NeoForgeInstallProfile {
    minecraft: string
    libraries: NeoForgeLibrary[]
}
