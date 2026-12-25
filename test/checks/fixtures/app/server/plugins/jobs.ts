import { jobs } from '../utils/jobs'
import { runNightly } from '../utils/run-checks'

export default jobs.plugin(() => {
  void jobs.workSchedules({ 'checks.nightly': runNightly })
})
