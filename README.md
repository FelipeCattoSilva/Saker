<p align="center">
  <img src="docs/assets/saker-readme-banner.png" alt="Saker IDE, a local workspace for AI agents" width="100%" />
</p>

# Saker IDE

Saker is a desktop workspace for running AI coding agents without losing track of your projects. It brings folders, Git worktrees, terminals, and agent sessions into a single place, so you can work on several things in parallel and pick up exactly where you left off.

Saker is a fork of Orca, with a local-first focus and its own project memory.

## Highlights

- **Projects and sessions**
  Organize folders and Git worktrees in one sidebar and launch agent terminals in any of them. Switch between sessions quickly and keep each workspace's context separate.

- **Saker Brain**
  Project decisions, notes, and next steps live in simple local files inside your workspace. Brain also shows how files and imports connect, so both you and your agents can understand the codebase. Move your notes between computers with a `.sakerbrain` export. Agents read and update the notes only when project instructions enable it.

- **Accounts and usage**
  Switch between supported provider accounts and check usage limits where available, without leaving the app.

- **Voice dictation**
  Dictate into the active terminal or text field using your configured speech model.

- **Mobile companion**
  The repository also contains a mobile client under `mobile/` for working with your Saker sessions on the go.

## Download for Windows

Open [**Releases → Assets**](https://github.com/FelipeCattoSilva/Saker/releases) and download `saker-windows-setup.exe` for Windows x64. The installer is unsigned. Its SHA-256 checksum is listed in the same release.

## Local data

Saker keeps project notes and workspace data on your computer. Agent providers and integrations may use the network when you use them. Your Saker Brain files stay in your workspace and are only changed by agents when the project instructions allow it.

## License

Saker is derived from [Orca](https://github.com/stablyai/orca) and distributed under the MIT License. See [LICENSE](LICENSE) for the original copyright and license notice.
