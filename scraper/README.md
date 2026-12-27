# jav_scraper

可扩展的 Python 3.10+ 多站点 JAV 元数据异步/同步刮削库。

## 特性

- **8 个内置可插拔站点**：FANZA/DMM、JavDB、JavBus、JavLibrary、MGStage、JAV321、AVSOX、FC2/FC2PPVDB
- **智能番号提取与标准化**：自动清理文件名噪声，识别有码、无码、FC2、素人（MGStage）、DMM CID
- **并发抓取 + 字段级合并**：按番号类型动态选择站点优先级，按字段优先级合并结果，并在 `field_sources` 中记录每个字段的来源站点
- **容错与反爬稳定机制**：HTTP/SOCKS 代理、随机 UA、按域名限速与退避重试、自定义 Cookie、Cloudflare/地区限制/登录墙检测
- **开箱即用**：提供同步 `scrape()`、异步 `async_scrape()`、本地磁盘缓存、封面下载、JSON/TOML 配置及 CLI

## 安装

```bash
pip install -r requirements.txt
```

## 快速开始

```python
from jav_scraper import scrape

result = scrape("SSIS-001")
print(result.to_dict(omit_empty=True))
print(result.field_sources)
```

### 命令行使用

```bash
python -m jav_scraper SSIS-001 --proxy http://127.0.0.1:7890 --omit-empty --download-cover ./covers/
```

## 运行单元测试

```bash
pytest -v
```
