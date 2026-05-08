export class CodebaseMcpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CodebaseMcpError";
  }
}

export class EmbedderError extends CodebaseMcpError {
  constructor(message: string) {
    super(message);
    this.name = "EmbedderError";
  }
}

export class ProjectNotFoundError extends CodebaseMcpError {
  constructor(name: string) {
    super(`Project "${name}" not found`);
    this.name = "ProjectNotFoundError";
  }
}

export class NoActiveProjectError extends CodebaseMcpError {
  constructor(message: string) {
    super(message);
    this.name = "NoActiveProjectError";
  }
}
