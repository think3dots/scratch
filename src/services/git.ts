import { invoke } from "@tauri-apps/api/core";

export interface GitStatus {
  isRepo: boolean;
  hasRemote: boolean;
  hasUpstream: boolean;
  remoteUrl: string | null;
  changedCount: number;
  aheadCount: number;
  currentBranch: string | null;
  error: string | null;
}

export interface GitResult {
  success: boolean;
  message: string | null;
  error: string | null;
}

export async function isGitAvailable(): Promise<boolean> {
  return invoke("git_is_available");
}

export async function getGitStatus(folder: string): Promise<GitStatus> {
  return invoke("git_get_status", { folder });
}

export async function initGitRepo(folder: string): Promise<void> {
  return invoke("git_init_repo", { folder });
}

export async function gitCommit(folder: string, message: string): Promise<GitResult> {
  return invoke("git_commit", { folder, message });
}

export async function gitPush(folder: string): Promise<GitResult> {
  return invoke("git_push", { folder });
}

export async function addRemote(folder: string, url: string): Promise<GitResult> {
  return invoke("git_add_remote", { folder, url });
}

export async function pushWithUpstream(folder: string): Promise<GitResult> {
  return invoke("git_push_with_upstream", { folder });
}
