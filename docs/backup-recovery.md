# 备份与恢复

[返回项目首页](../README.zh-CN.md) · [更新版本](installation.md#更新版本) · [故障排查](troubleshooting.md)

## 需要保存什么

| 内容                                   | 保存方式                                          |
| -------------------------------------- | ------------------------------------------------- |
| 资讯、原始版本、分析记录、来源配置     | 数据库备份                                        |
| 收藏、已读、项目、Stars 历史、推荐设置 | 数据库备份                                        |
| 摘要重试额度、失败诊断、仓库退避与额度冷却 | 数据库备份                                    |
| 模型密钥、数据库连接、代理、研究偏好   | 单独妥善保存 `.env`，不包含在数据库备份中         |
| 使用的程序版本                         | 记录 `git rev-parse HEAD`，便于恢复时核对迁移版本 |

不要提交 `.env`、`.runtime/` 或 `backups/`。迁移或升级前建议创建一份备份，并把备份文件另存到独立存储位置。

## 创建备份

保持 PostgreSQL 运行，在项目根目录执行，PowerShell 和 WSL 通用：

```text
uv run python scripts/backup.py
```

成功后输出备份位置、SHA-256 与表计数。`backups/` 中生成同名的两个文件，需一起保存：

```text
frontiersignal-<UTC时间>.dump   PostgreSQL 自定义格式备份
frontiersignal-<UTC时间>.json   校验和、备份时间与表计数
```

默认文件名使用 UTC，可能与本地日期不同。已存在的输出文件不会被覆盖。备份使用一致的数据库快照，不要求先停止应用；导出的数据与清单计数来自同一个快照。

指定文件名时可以使用：

```text
uv run python scripts/backup.py --output backups/before-upgrade.dump
```

## 验证备份可恢复

```text
uv run python scripts/backup.py --verify
```

这个命令会**新建一份备份**，创建随机名称的验证数据库，恢复并比较各业务表记录数，再清理自己创建的验证库。需要 `CREATE DATABASE` 权限，不会覆盖应用数据库。

迁移 `a7c92e10b641` 后备份包含 14 张业务表，增加 `repository_tracking`；升级前库仍可使用新脚本备份其已有 13 张表。旧版本备份按照自身 JSON 清单核验，不要求旧备份具有后来新增的表。验证通过代表该次恢复与计数核验成功，不等同于完整业务回归。

开发环境可另执行 `uv run python scripts/integration_db.py --verify-backup`，在随机隔离库中验证迁移、查询及恢复后的失败诊断、实际 usage、重试额度和仓库退避字段；需要兼容的 PostgreSQL 客户端工具。此命令验证受控夹具，不会备份、迁移或切换当前应用库，也不建立自动备份计划。

## 恢复到新数据库

1. 准备配套的 `.dump` 和 `.json`，确认 PostgreSQL 正在运行，账户有建库权限。
2. 选择一个**尚不存在**的数据库名。把下列文件路径替换为真实文件名：

```text
uv run python scripts/backup.py --restore "backups/替换为实际文件名.dump" --new-database frontiersignal_restored
```

3. 检查输出的 `restored_database` 和计数。校验和不一致或目标库已存在时，工具会拒绝继续；恢复失败留下的新库不会自动成为应用主库。
4. 验证成功后停止后端，将 `.env` 中 `FS_DATABASE_URL` 的数据库名改为 `frontiersignal_restored`。主机、端口和凭据以目标实例为准；若连接由进程环境变量指定，也需相应修改。
5. 执行迁移并重新启动：

```text
uv run alembic upgrade head
```

6. 检查健康接口、资讯数量、收藏、来源和 Stars 历史。确认完成前保留原数据库和备份。

工具不覆盖已有库、不使用 `--clean`，也不自动切换应用连接。不要用删除数据卷或重建整个 PostgreSQL 实例替代恢复步骤。

## PostgreSQL 工具选择

备份工具按顺序使用：进程环境变量 `FS_PG_BIN` 指定的目录、WSL 用户态安装目录、PATH 中的工具，最后才是项目的 Docker Compose `db` 容器。

默认数据库为 PostgreSQL 18，备份客户端应使用兼容的主版本，不能低于服务端。已有外部数据库不应误用本项目 Docker 容器中的连接，建议显式指定工具目录。例如：

```powershell
$env:FS_PG_BIN = "C:/Program Files/PostgreSQL/18/bin"
```

```bash
export FS_PG_BIN=/usr/lib/postgresql/18/bin
```

二进制备份由 Python 直接写入文件，避免使用 PowerShell 的文本重定向保存 `pg_dump` 输出。

## 历史恢复演练

下列记录来自开发环境，不包含在仓库下载内容中，也不需要新用户寻找这些文件。更多验证见 [历史验收记录](validation-history.md)。

<details>
<summary>查看带日期的备份与恢复记录</summary>

2026-10-23 B4–B8 收尾（文件名使用 UTC）：
`backups/frontiersignal-20261022T211540203373Z.dump`，SHA-256
`a8cedb4b40896a8c9578a0d77f1752196cb2c28d6c0c152a057c8bd59e7ab490`。
独立恢复库的 13 张表全部一致：16 个来源、1303 条资讯、2006 个原始版本、418 个任务、
1397 次分析尝试、7 个分类、258 条关联、0 个向量、179 个仓库、278 个 Stars 快照，
以及 1 份推荐设置、4 条真实视口展示记录、3 个运行状态样本。没有覆盖原库。
该备份在恢复自动调度前生成；运行状态样本不能替代真实 24 小时观察。

迁移前备份 `pre-b4-b8-20261022T203454Z.dump` 保留 1196 条资讯。修复 HF 采集范围历史清理问题时，
仅从其独立恢复库读取原扫描记录，与新记录合并；没有回滚资讯、游标进度或用户设置。

2026-10-22：真实 PostgreSQL 18.6 从 210 条资讯、210 个原始版本、7 个来源、10 个任务
生成备份并在新库中恢复，8 张业务表计数全部一致。测试库清理后原应用库继续使用。
这是实际备份/恢复验证；不等同于 Windows Docker Desktop 上的恢复实测。

同日最终复测：`backups/frontiersignal-20261022T050353813653Z.dump`，
SHA-256 `081e0513c2bc343a58e294ec9db3132173acab687eb18bde4f433fb5b3b258d7`。
包含 8 个来源、244 条资讯、326 个原始版本、24 个任务、7 个分类；分析调用、关联、
向量表均为 0，符合未配置真实模型的实际状态。新库恢复后全部 8 张业务表计数一致。

中文模型接入后再次演练：`backups/frontiersignal-20261022T064930476333Z.dump`，
SHA-256 `9e85a44562c034cb6d54fbd633e2a8adc75fccf6358483de4bcaf75b005cfa87`。
保存 244 条资讯、326 个原始版本、29 个任务、26 次真实分析尝试；新库恢复后 8 张业务表
计数全部一致。密钥仍只在 `.env`，不包含在数据库备份中。

技术推荐优化后演练：`backups/frontiersignal-20261022T093330612669Z.dump`，
SHA-256 `de46e536fc81540a5f4c934a1b8d684f8df2146063a1f2ef2a913f50a5c91037`。
含 13 个来源、509 条资讯、734 个原始版本、99 个任务、307 次分析尝试、38 个候选项目、
48 条 Stars 快照。恢复到新库后 10 张业务表计数一致；没有覆盖主库。

增长动量重构后演练：`backups/frontiersignal-20261022T132708144870Z.dump`，
SHA-256 `477961b9d4220fdadf4f9261e0ed5a5794573935e665f2c42c32704fb2c9daf1`。
含 13 个来源、606 条资讯、914 个原始版本、149 个任务、458 次分析尝试、66 个候选仓库、
98 条本地快照；包含新增官方获星历史字段，恢复到新库后 10 张业务表计数一致。

B1/B2 扩展后演练（2026-10-23，Asia/Shanghai）：
`backups/frontiersignal-20261022T162608083487Z.dump`（文件名采用 UTC），
SHA-256 `0fb7fdd44cc3a7fd183bad6298ea3de93a0dcbe6238fac3a26d37a139025a357`。
包含 15 个来源、849 条资讯、1271 个原始版本、244 个任务、818 次分析尝试、7 个分类、
108 条候选关联、0 个向量、109 个仓库、172 条 Stars 快照。恢复到独立新库后 10 张表计数一致；
原应用数据库未覆盖，发布者和模型字段随既有 JSON 一并备份，无新增迁移。

B3 创作模型扩展及规格摘录修正后演练（2026-10-23，Asia/Shanghai）：
`backups/frontiersignal-20261022T173240673877Z.dump`（文件名采用 UTC），
SHA-256 `494bbc85940a38b0109dad16639b42d37f96a1456e29f366c8f3b2d72471e0e6`。
包含 15 个来源、1149 条资讯、1809 个原始版本、319 个任务、958 次分析尝试、7 个分类、
127 条候选关联、0 个向量、139 个仓库、222 条 Stars 快照。独立恢复库 10 张表计数全部一致，
只清理本次创建的验证库，没有覆盖应用数据库；模型任务、模态和规格原文随 JSON 保存。

</details>
