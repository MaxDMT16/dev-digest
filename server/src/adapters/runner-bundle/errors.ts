import { AppError } from '../../platform/errors.js';

/** The built CI runner (`agent-runner/dist`) is absent, empty or unreadable. */
export class RunnerBundleMissingError extends AppError {
  constructor() {
    super(
      'ci_runner_bundle_missing',
      'Runner bundle not built: run `cd agent-runner && pnpm build`',
      503,
    );
  }
}
