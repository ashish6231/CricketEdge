UPDATE CricketLeague
SET activeRule = CASE `key`
  WHEN 'womensbigbashleague' THEN 'high-pnl'
  WHEN 'internationalleaguet20' THEN 'low-lay'
END
WHERE (`key` = 'womensbigbashleague' AND activeRule IS NULL)
   OR (`key` = 'internationalleaguet20' AND (activeRule IS NULL OR activeRule = 'low-back'));
