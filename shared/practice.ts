import { emptyCommunity, invalidResult, type CommunityRules, type CommunityRequest } from './community'

// 每个编辑器 iframe / 独立导出页面只记录本次试玩，不经过线上游戏接口。
export function practiceCommunity(rules: CommunityRules) {
  const snapshot = emptyCommunity(rules, true)
  let round: { id: string; started: number; result?: string } | undefined
  return (request: CommunityRequest) => {
    if (request.op === 'start') {
      round = { id: crypto.randomUUID(), started: performance.now() }
      return { roundId: round.id }
    }
    if (request.op === 'read') return snapshot
    if (!round || request.roundId !== round.id) throw Error('对局无效或已开始新一局')
    const { scores = {}, stats = {} } = request
    const result = JSON.stringify([Object.entries(scores).sort(), Object.entries(stats).sort()])
    if (round.result === result) return snapshot
    if (round.result) throw Error('本局已结算')
    const problem = invalidResult(rules, request, performance.now() - round.started)
    if (problem) throw Error(problem)
    for (const [key, score] of Object.entries(scores)) {
      const board = snapshot.boards[key]
      if (
        board.myScore !== null &&
        (rules.boards[key].order === 'asc' ? board.myScore <= score : board.myScore >= score)
      )
        continue
      board.rankings = [{ nickname: '我（试玩）', rank: 1, score, isMe: true }]
      board.myRank = 1
      board.myScore = score
      board.totalPlayers = 1
    }
    for (const [key, amount] of Object.entries(stats)) {
      snapshot.totals[key] = rules.stats[key].type === 'players' ? 1 : snapshot.totals[key] + amount
    }
    round.result = result
    return snapshot
  }
}
