CREATE TABLE IF NOT EXISTS CricketResearch (
  matchId VARCHAR(96) NOT NULL,
  startMs BIGINT NOT NULL,
  stage CHAR(2) NOT NULL,
  observedMs BIGINT NOT NULL,
  payload LONGTEXT NOT NULL,
  PRIMARY KEY (matchId, startMs, stage)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
