# M3-B 河北专升本政策与历年分数线数据口径规范

本规范作为 M3 开工前置门禁，确保系统内所有专业对照、院校信息与历年分数线**口径透明、来源可溯、不混同三类分数线、不伪造官方核验状态**。

## 1. 三类分数线口径定义（`line_type`）

| 枚举值 | 中文名称 | 业务口径 | `school_id` / `school_uid` 约束 |
| :--- | :--- | :--- | :--- |
| `provincial_control` | **省控线** | 河北省教育考试院公布的各联考专业大类最低控制分数线（上线门槛） | **必须为 `null`**（全省联考组口径） |
| `filing_min` | **投档线** | 平行志愿/一志愿向某院校某本科专业投档的最低分数线 | **必须关联有效院校** |
| `admission_min` | **录取最低分** | 院校最终完成录取的最低分（含征集/调剂后口径差异时需在 `note` 注明） | **必须关联有效院校** |

## 2. 考生类别（`candidate_category`）

- `ordinary`：普通考生（含应届专科毕业生常规通道）
- `special_poor`：原建档立卡贫困家庭毕业生专项计划
- `retired_soldier`：退役大学生士兵专项计划
- `skill_competition`：技能拔尖人才/获奖免试或单列通道

## 3. 核验状态红线（`verification_status`）

- `verified`：仅限用户或维护者直接对照河北省教育考试院/院校当年官方 PDF 公告逐条核对录入的数据。
- `sample_reference`：内置离线参考样本，用于演示对比与结构化追踪；界面必须醒目提示“参考样本，报考前请以当年官方文件复核并可一键补录官方线”。
- `unverified`：待核实条目。

## 4. 政策种子文件格式（`backend/seed_data/policy_hebei_reference.json`）

> 注意：文件扩展名为 `.json` 而非 `.zsb.json`，不干扰题库共享包加载器。

```json
{
  "schema_version": "1.0",
  "region": "hebei",
  "generated_note": "河北专升本政策与历年三类分数线离线参考样本",
  "major_mappings": [
    {
      "uid": "hb-mm-2026-cs-01",
      "junior_major_code": "510201",
      "junior_major_name": "计算机应用技术",
      "undergrad_major_name": "计算机科学与技术",
      "joint_group": "ligong3",
      "exam_subjects": ["政治", "英语", "高等数学（一）", "信息技术概论"],
      "policy_year": 2026,
      "source_ref": "河北省教育厅普通专升本专业对照参考目录（内置参考样本）",
      "verification_status": "sample_reference",
      "note": "同联考组可兼报软件工程、物联网工程等相近本科专业"
    }
  ],
  "schools": [
    {
      "uid": "hb-sch-hbut",
      "school_code": "10082",
      "name": "河北科技大学",
      "city": "石家庄",
      "school_type": "public",
      "tuition_min": 4900,
      "tuition_max": 5390,
      "joint_groups": ["ligong3"],
      "majors": ["计算机科学与技术", "软件工程", "网络工程"],
      "official_url": "https://zs.hebust.edu.cn/",
      "source_ref": "河北专升本招生院校参考名录（内置参考样本）",
      "verification_status": "sample_reference",
      "note": "公办本科院校"
    }
  ],
  "score_lines": [
    {
      "uid": "hb-line-2026-ligong3-ctrl-ord",
      "year": 2026,
      "joint_group": "ligong3",
      "undergrad_major": "联考组通用",
      "school_uid": null,
      "candidate_category": "ordinary",
      "line_type": "provincial_control",
      "score": 215,
      "full_score": 500,
      "plan_count": null,
      "source_ref": "河北省教育考试院历年省控线参考（内置参考样本，请以官方公告复核）",
      "verification_status": "sample_reference",
      "note": "理工 3 联考组 500 分制"
    }
  ]
}
```
